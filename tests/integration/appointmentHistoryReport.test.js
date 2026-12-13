"use strict";

// The admin appointment history report: admin only, filters by Manila day and
// service, pages without splitting a day's figures, names patients and the staff
// in charge, and logs every export.
const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish, localAt } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const SystemLog = require("../../models/SystemLog");

const PATH = "/admin/reports/appointment-history";

const seed = async ({ doctor, midwife, resident, parent }) => {
  const mission = await MissionSchedule.create({ date: localAt("2026-11-24", "00:00"), createdBy: doctor.user._id, categories: [] });
  const base = (fields) => ({
    _id: new mongoose.Types.ObjectId(),
    resident: resident.user._id,
    ageTier: 3,
    prioritySortKey: 3,
    statusHistory: [],
    createdAt: localAt("2026-11-01", "08:00"),
    updatedAt: localAt("2026-11-01", "08:00"),
    ...fields,
  });
  const rows = [
    base({ consultationType: "general_checkup", status: "completed", missionSchedule: mission._id, slotStart: localAt("2026-11-24", "09:00"), completedBy: doctor.user._id, assignedBy: doctor.user._id, completedAt: localAt("2026-11-24", "09:20") }),
    // No assignedBy: the mission's creator is the one in charge.
    base({ consultationType: "consultation", status: "confirmed", missionSchedule: mission._id, slotStart: localAt("2026-11-24", "10:00") }),
    base({ consultationType: "immunization", status: "completed", resident: parent.user._id, childName: "Test Baby", slotStart: localAt("2026-11-26", "08:00"), completedBy: midwife.user._id, completedAt: localAt("2026-11-26", "08:15") }),
    base({ consultationType: "bp_checking", status: "cancelled", slotStart: localAt("2026-11-26", "09:00") }),
    // Waiting in the queue with no time: filed under the day it was asked for.
    base({ consultationType: "prenatal", status: "pending", createdAt: localAt("2026-11-25", "14:00") }),
    // 00:30 in Manila is still the previous day in UTC; the report uses the Manila day.
    base({ consultationType: "bp_checking", status: "confirmed", slotStart: localAt("2026-11-28", "00:30") }),
  ];
  // 30 BP visits on one day, so a page boundary falls inside it.
  for (let index = 0; index < 30; index += 1) {
    const minute = String(index % 60).padStart(2, "0");
    rows.push(base({ consultationType: "bp_checking", status: "completed", slotStart: localAt("2026-11-20", `08:${minute}`), completedBy: midwife.user._id }));
  }
  await Appointment.collection.insertMany(rows);
};

const run = async ({ request }, check) => {
  const admin = await createUser("admin");
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const bhw = await createUser("bhw");
  const resident = await createUser("resident");
  const parent = await createUser("resident");
  await seed({ doctor, midwife, resident, parent });
  const get = (who, query = "", path = PATH) => request(`${path}${query}`, { token: who?.token });

  console.log("\nOnly admins read or export the history");
  check("signed out is refused (401)", (await get(null)).status === 401);
  for (const [label, who] of [["doctor", doctor], ["midwife", midwife], ["BHW", bhw], ["resident", resident]]) {
    check(`a ${label} cannot read it (403)`, (await get(who)).status === 403);
    check(`a ${label} cannot export it (403)`, (await get(who, "", `${PATH}/export`)).status === 403);
  }

  console.log("\nEvery date, newest first");
  const all = await get(admin);
  check("an admin reads it (200)", all.status === 200, `${all.status} ${all.body.message}`);
  const { summary } = all.body;
  check("figures cover everything the filters match", summary.total === 36 && summary.days === 5 && summary.completed === 32 && summary.cancelled === 1, JSON.stringify(summary));
  check("rows run newest day first", all.body.appointments[0].day === "2026-11-28");
  check("the Manila day is used, not the UTC day", all.body.appointments[0].slotStart === localAt("2026-11-28", "00:30").toISOString());
  check("a queued request is filed under the day it was made", all.body.appointments.some((row) => row.status === "pending" && row.day === "2026-11-25"));
  check("one page holds 25 rows", all.body.appointments.length === 25 && all.body.totalPages === 2);
  const text = JSON.stringify(all.body);
  check("no contact details leave the server", !text.includes("@maslogcare.test") && !text.includes("09170000000"));

  console.log("\nA day split across pages keeps its whole-day figures");
  const second = await get(admin, "?page=2");
  const split = (page) => page.body.days.find((day) => day.day === "2026-11-20");
  check("the day appears on both pages", Boolean(split(all)) && Boolean(split(second)));
  check("both pages count all 30 of its visits", split(all)?.count === 30 && split(second)?.count === 30, `${split(all)?.count} ${split(second)?.count}`);
  check("the second page ends with the day's last rows", second.body.appointments.length === 11);
  check("the second page marks the day as continued", split(second)?.continued === true && split(all)?.continued === false);
  check("a day that starts on its page is not marked continued", all.body.days[0].continued === false);

  console.log("\nEvery service has its own figures");
  const figure = (page, service) => page.body.services.find((item) => item.service === service);
  check("all five services are counted", all.body.services.length === 5, JSON.stringify(all.body.services));
  check("BP counts its 32 visits, 30 completed and 1 cancelled", figure(all, "bp_checking")?.total === 32 && figure(all, "bp_checking").completed === 30 && figure(all, "bp_checking").cancelled === 1, JSON.stringify(figure(all, "bp_checking")));
  check("the service figures add up to the total", all.body.services.reduce((sum, item) => sum + item.total, 0) === summary.total);
  const narrowed = await get(admin, "?category=immunization&from=2026-11-24&to=2026-11-26");
  check("dates narrow the service figures", narrowed.body.services.reduce((sum, item) => sum + item.total, 0) === 5, JSON.stringify(narrowed.body.services));
  check("the service filter does not hide the other services", figure(narrowed, "general_checkup")?.total === 1 && narrowed.body.summary.total === 1);

  console.log("\nFilters work together");
  const mission = await get(admin, "?from=2026-11-24&to=2026-11-24");
  check("one day holds its two mission visits", mission.body.appointments.length === 2 && mission.body.summary.days === 1);
  const missionDay = mission.body.days[0];
  check("the doctor is in charge of that day", missionDay.inCharge.length === 1 && missionDay.inCharge[0].name === doctor.user.fullname && missionDay.inCharge[0].count === 2, JSON.stringify(missionDay));
  const unassigned = mission.body.appointments.find((row) => row.service === "consultation");
  check("a visit with no assignment names the mission's creator", unassigned?.inCharge?.basis === "mission" && unassigned.inCharge.role === "doctor");
  const immunization = await get(admin, "?category=immunization&from=2026-11-26&to=2026-11-26");
  const visit = immunization.body.appointments[0];
  check("service and date narrow to one visit", immunization.body.appointments.length === 1 && visit?.service === "immunization");
  check("the child is the patient, the parent beside", visit?.patient.name === "Test Baby" && visit.patient.accountHolder === parent.user.fullname);
  check("the midwife who completed it is in charge", visit?.inCharge?.name === midwife.user.fullname && visit.inCharge.basis === "completed");
  const none = await get(admin, "?category=bp_checking&from=2026-11-26&to=2026-11-26");
  check("a visit with no staff reference has no one in charge", none.body.appointments[0]?.inCharge === null && none.body.days[0]?.inCharge.length === 0);
  const empty = await get(admin, "?from=2030-01-01");
  check("nothing in range is an empty page, not an error", empty.status === 200 && empty.body.appointments.length === 0 && empty.body.summary.total === 0);
  check("a malformed date is refused (400)", (await get(admin, "?from=26-11-2026")).status === 400);
  check("an unknown service is refused (400)", (await get(admin, "?category=surgery")).status === 400);
  const ended = await get(admin, "?outcomes=completed,cancelled,no_show&from=2026-11-24&to=2026-11-26");
  const endedStatuses = ended.body.appointments.map((row) => row.status).sort();
  check("outcomes keep completed, cancelled and past booked visits, not the queue", JSON.stringify(endedStatuses) === JSON.stringify(["cancelled", "completed", "completed", "confirmed"]), JSON.stringify(endedStatuses));
  const noShows = await get(admin, "?outcomes=no_show");
  check("a no-show is a booked visit whose day has passed", noShows.body.appointments.length === 2 && noShows.body.appointments.every((row) => row.status === "confirmed"), JSON.stringify(noShows.body.appointments.map((row) => row.day)));
  const completedOnly = await get(admin, "?outcomes=completed&from=2026-11-24&to=2026-11-24");
  check("an outcome narrows the day's whole count too", completedOnly.body.days[0]?.count === 1 && completedOnly.body.appointments.length === 1);
  check("an unknown outcome is refused (400)", (await get(admin, "?outcomes=completed,processing")).status === 400);
  const extra = (fields) => ({ _id: new mongoose.Types.ObjectId(), resident: resident.user._id, ageTier: 3, prioritySortKey: 3, statusHistory: [], createdAt: localAt("2026-11-25", "08:00"), updatedAt: localAt("2026-11-25", "08:00"), ...fields });
  await Appointment.collection.insertMany([
    // Being seen right now: no list from a dashboard bar shows it.
    extra({ consultationType: "consultation", status: "processing", slotStart: localAt("2026-11-24", "11:00") }),
    // Booked with no time yet: filed under the day it was made, and upcoming, never a no-show.
    extra({ consultationType: "general_checkup", status: "confirmed" }),
  ]);
  const notUnderWay = await get(admin, "?outcomes=completed,cancelled,no_show,upcoming,waiting&from=2026-11-24&to=2026-11-26");
  const notUnderWayStatuses = notUnderWay.body.appointments.map((row) => row.status).sort();
  check("every outcome but under way keeps the queue and leaves out the visit being seen", JSON.stringify(notUnderWayStatuses) === JSON.stringify(["cancelled", "completed", "completed", "confirmed", "confirmed", "pending"]), JSON.stringify(notUnderWayStatuses));
  const upcoming = await get(admin, "?outcomes=upcoming");
  check("a booked visit with no time yet is upcoming, never a no-show", upcoming.body.appointments.length === 1 && upcoming.body.appointments[0].service === "general_checkup" && upcoming.body.appointments[0].day === "2026-11-25", JSON.stringify(upcoming.body.appointments.map((row) => row.day)));

  console.log("\nExport");
  const exported = await get(admin, "?category=bp_checking", `${PATH}/export`);
  check("an admin exports (200)", exported.status === 200, `${exported.status} ${exported.body.message}`);
  check("it groups every matching row by day", exported.body.days.length === 3 && exported.body.days.every((day) => day.appointments.length === day.count), JSON.stringify(exported.body.days.map((day) => day.count)));
  check("it echoes the filters and is not cut off", exported.body.filters.category === "bp_checking" && exported.body.truncated === false);
  const log = await SystemLog.findOne({ action: "APPOINTMENT_HISTORY_EXPORTED" }).sort({ createdAt: -1 }).lean();
  check("the export is logged against the admin", String(log?.userId) === String(admin.user._id) && log.metadata.rows === 32 && log.metadata.category === "bp_checking", JSON.stringify(log?.metadata));
  check("the log names no patient", !JSON.stringify(log).includes("Test Baby") && !JSON.stringify(log).includes(resident.user.fullname));
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("the suite ran to the end", false, error.stack);
  }
  await finish(harness, tally);
})();
