"use strict";

// A doctor's follow-up date becomes a confirmed visit when the visit is completed.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const h = require("./helpers/followUpHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const Notification = require("../../models/Notification");
const Holiday = require("../../models/Holiday");
const ProviderAbsence = require("../../models/ProviderAbsence");
const SystemLog = require("../../models/SystemLog");

const run = async ({ request }, check) => {
  await Promise.all([Appointment.init(), MedicalRecord.init()]);
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const resident = await createUser("resident");
  const [d1, d2, d3, d4, d5, d6, d7] = h.workdays();

  const finishVisit = async (followUpDate, extra = {}, type = "general_checkup", who = doctor) => {
    const visit = await h.visitToday(resident, type);
    const response = await h.complete(request, visit, who, { followUpDate, ...extra });
    return { visit, response };
  };
  const refusedCleanly = async (visit, response, message) =>
    response.status === 409 &&
    response.body.code === "FOLLOW_UP_DATE_UNAVAILABLE" &&
    response.body.message === message &&
    (await Appointment.findById(visit._id)).status === "confirmed" &&
    (await MedicalRecord.countDocuments({ appointment: visit._id })) === 0;

  console.log("\nStandard hours when no mission covers the day");
  const first = await finishVisit(d1);
  check("the visit completes", first.response.status === 201, JSON.stringify(first.response.body).slice(0, 300));
  const [next] = await h.followUps();
  check("booked at once", next?.status === "confirmed" && h.keyOf(next.slotStart) === d1, JSON.stringify(next));
  check("at the start of the doctor's day", next && h.timeOf(next.slotStart) === "08:00" && !next.missionSchedule);
  check("a checkup lasts 15 minutes", next && next.slotEnd - next.slotStart === 15 * 60 * 1000);
  check("linked to the record and doctor", Boolean(next?.sourceEncounter) && String(next?.scheduledProvider) === String(doctor.user._id));
  check("the patient is told", (await Notification.countDocuments({ appointment: next?._id, type: "appointment_confirmed" })) === 1);
  await new Promise((resolve) => setTimeout(resolve, 150));
  check("the booking is audited", (await SystemLog.countDocuments({ action: "APPOINTMENT_FOLLOW_UP_CREATED", resourceId: String(next?._id) })) === 1);

  await finishVisit(d1);
  const onFirstDay = await h.followUps();
  check("a second follow-up takes the next time", onFirstDay.length === 2 && h.timeOf(onFirstDay[1].slotStart) === "08:15");

  console.log("\nA mission that offers the service");
  const mission = await h.missionOn(doctor, d2);
  await finishVisit(d2);
  const [onMission] = await h.followUps({ missionSchedule: mission._id });
  check("takes a mission slot", onMission && h.timeOf(onMission.slotStart) === "13:00" && onMission.assignedDurationMinutes === 20);

  const fullMission = await h.missionOn(doctor, d3, { start: "13:00", end: "13:20" });
  await finishVisit(d3);
  const full = await finishVisit(d3);
  check("a full day is refused, naming the next open date",
    await refusedCleanly(full.visit, full.response, `That date is full. The next open date is ${h.monthDay(h.keyOf(new Date(h.dayAt(d3).getTime() + 24 * 60 * 60 * 1000)))}.`),
    JSON.stringify(full.response.body));
  check("the full mission holds one", (await h.followUps({ missionSchedule: fullMission._id })).length === 1);

  console.log("\nDays nobody can be seen");
  const sunday = await finishVisit(h.sundayNextMonth());
  check("Sunday", await refusedCleanly(sunday.visit, sunday.response, "The health center does not see patients on that day. Choose another date."), JSON.stringify(sunday.response.body));
  await Holiday.create({ name: "Test holiday", startDate: d4, endDate: d4, createdBy: doctor.user._id });
  const holiday = await finishVisit(d4);
  check("holiday", await refusedCleanly(holiday.visit, holiday.response, "That date is a holiday. Choose another date."), JSON.stringify(holiday.response.body));
  await ProviderAbsence.create({ provider: doctor.user._id, startDate: d5, endDate: d5, reason: "leave", createdBy: doctor.user._id });
  const away = await finishVisit(d5);
  check("doctor away", await refusedCleanly(away.visit, away.response, "You are recorded as away on that date. Choose another date."), JSON.stringify(away.response.body));

  console.log("\nOne visit, one follow-up");
  const before = (await h.followUps()).length;
  await h.complete(request, first.visit, doctor, { followUpDate: d1 });
  check("completing again books nothing more", (await h.followUps()).length === before);

  await finishVisit(d6);
  await finishVisit(`${d6}T00:00:00+08:00`);
  const sameDay = (await h.followUps()).filter((row) => h.keyOf(row.slotStart) === d6);
  check("a date and a timestamp name the same day", sameDay.length === 2, String(sameDay.length));

  console.log("\nWho books");
  const count = (await h.followUps()).length;
  const prenatal = await finishVisit(d6, {}, "prenatal", midwife);
  const good = await finishVisit(d6, { healthStatus: "good" });
  check("both completions succeed", prenatal.response.status === 201 && good.response.status === 201, JSON.stringify([prenatal.response.body.message, good.response.body.message]));
  check("a midwife date and a good status book nothing", (await h.followUps()).length === count);

  console.log("\nTwo completions for the last mission slot");
  await h.missionOn(doctor, d7, { start: "13:00", end: "13:20" });
  const visits = [await h.visitToday(resident), await h.visitToday(resident)];
  const results = await Promise.all(visits.map((visit) => h.complete(request, visit, doctor, { followUpDate: d7 })));
  const statuses = results.map((result) => result.status).sort();
  check("one succeeds and one is told the day is full", statuses[0] === 201 && statuses[1] === 409, JSON.stringify(statuses));
  check("one follow-up holds the slot", (await h.followUps()).filter((row) => h.keyOf(row.slotStart) === d7).length === 1);
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("run finished", false, error.stack);
  }
  await finish(harness, tally);
})();
