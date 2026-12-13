"use strict";

// Staff book a registered resident into a later date and time.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Holiday = require("../../models/Holiday");
const MissionSchedule = require("../../models/MissionSchedule");
const ProviderAbsence = require("../../models/ProviderAbsence");
const { addDays, dayKeyOf, dayStartOf, startOfDay } = require("../../services/immunization/weeklyCalendar");
const Notification = require("../../models/Notification");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { loadBookedForMission } = require("../../services/appointment/slotService");
const { syncFollowUpsForMission } = require("../../services/followUp/missionSync");

const today = () => startOfDay(new Date());

/** The first date after today on that weekday, `weeks` further on. */
const dayAhead = (weekday, weeks = 0) => {
  let day = addDays(today(), 1);
  while (day.getDay() !== weekday) day = addDays(day, 1);
  return dayKeyOf(addDays(day, weeks * 7));
};

const run = async ({ request }, check) => {
  await Appointment.init();
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const bhw = await createUser("bhw");
  const resident = await createUser("resident");

  const options = (staff, consultationType, date) =>
    request(`/appointments/upcoming/options?consultationType=${consultationType}&date=${date}`, { token: staff.token });
  const slotsOf = (response) => response.body.day?.slots ?? [];
  const timesOf = (response) => slotsOf(response).map((slot) => slot.time);

  console.log("\nOpen times");
  const mon = dayAhead(1);
  const thu = dayAhead(4);

  const bp = await options(bhw, "bp_checking", mon);
  check("the calendar's own shape", bp.status === 200 && bp.body.scheduling === "regular" && bp.body.day?.dateKey === mon && timesOf(bp)[0] === "08:00", JSON.stringify(bp.body).slice(0, 300));
  const prenatal = await options(midwife, "prenatal", thu);
  check("prenatal is Thursday afternoon", timesOf(prenatal)[0] === "13:00" && timesOf(prenatal).at(-1) === "16:40", timesOf(prenatal).join());
  const checkup = await options(doctor, "general_checkup", mon);
  check("no mission: standard hours, a visit length apart", timesOf(checkup)[0] === "08:00" && timesOf(checkup)[1] === "08:15", timesOf(checkup).slice(0, 3).join());
  check("today offers nothing", slotsOf(await options(bhw, "bp_checking", dayKeyOf(today()))).length === 0);
  check("Sunday is closed", (await options(doctor, "general_checkup", dayAhead(0))).body.day?.status === "closed");
  const monthOnly = await request("/appointments/upcoming/options?consultationType=bp_checking", { token: bhw.token });
  check("with no date, a later open day is chosen", !monthOnly.body.day || monthOnly.body.day.dateKey > dayKeyOf(today()), monthOnly.body.day?.dateKey);

  const holidayKey = dayAhead(2, 1);
  await Holiday.collection.insertOne({ name: "Test holiday", startDate: holidayKey, endDate: holidayKey });
  const holiday = await options(bhw, "bp_checking", holidayKey);
  check("a holiday is closed and named", holiday.body.day?.status === "holiday" && holiday.body.day.holidayName === "Test holiday" && slotsOf(holiday).length === 0, JSON.stringify(holiday.body.day));

  const awayKey = dayAhead(3, 1);
  await ProviderAbsence.create({ provider: doctor.user._id, startDate: awayKey, endDate: awayKey, reason: ProviderAbsence.schema.path("reason").enumValues[0], createdBy: doctor.user._id });
  const away = await options(doctor, "consultation", awayKey);
  check("a day the doctor is away is closed", away.body.day?.status === "closed" && slotsOf(away).length === 0, JSON.stringify(away.body.day));

  const missionKey = dayAhead(5, 1);
  await MissionSchedule.create({ date: dayStartOf(missionKey), morningStart: "09:00", morningEnd: "10:00", afternoonStart: "13:00", afternoonEnd: "13:00", categories: [{ categoryKey: "general_checkup", durationMinutes: 15 }], createdBy: doctor.user._id });
  const onMission = timesOf(await options(doctor, "general_checkup", missionKey));
  check("a mission sets the hours", onMission[0] === "09:00" && onMission.at(-1) === "09:45", onMission.join());

  console.log("\nWho may look");
  check("another line is refused", (await options(doctor, "prenatal", thu)).status === 403);
  check("immunization is refused", (await options(midwife, "immunization", thu)).status === 400);
  check("residents cannot", (await options(resident, "bp_checking", mon)).status === 403);
  check("a bad date is refused", (await options(bhw, "bp_checking", "soon")).status === 400);

  console.log("\nBooking");
  const residents = [];
  for (let i = 0; i < 12; i += 1) residents.push(await createUser("resident"));
  const book = (staff, who, consultationType, appointmentDate, slotStart, extra = {}) =>
    request("/appointments/upcoming", { method: "POST", token: staff.token, body: { residentId: String(who.user._id), consultationType, appointmentDate, slotStart, description: "Test booking reason", ...extra } });
  const rowsOf = (who) => Appointment.find({ resident: who.user._id }).lean();
  const slotAt = async (staff, consultationType, date, index = 0) => slotsOf(await options(staff, consultationType, date))[index]?.start;

  const day = dayAhead(1, 2);
  const firstBp = await slotAt(bhw, "bp_checking", day);
  const booked = await book(bhw, residents[0], "bp_checking", day, firstBp);
  const [row] = await rowsOf(residents[0]);
  check("saved as a confirmed staff booking", booked.status === 201 && row?.status === "confirmed" && row.source === "staff_booked" && row.slotStart.toISOString() === firstBp, JSON.stringify(booked.body));
  await new Promise((resolve) => setTimeout(resolve, 150));
  check("audited", (await SystemLog.countDocuments({ action: "APPOINTMENT_STAFF_BOOKED", resourceId: String(row?._id) })) === 1);
  check("the resident is notified", (await Notification.countDocuments({ appointment: row?._id, type: "appointment_confirmed" })) === 1);
  check("the time is no longer offered", (await slotAt(bhw, "bp_checking", day)) !== firstBp);

  const prenatalDay = dayAhead(4, 2);
  const booksPrenatal = await book(midwife, residents[1], "prenatal", prenatalDay, await slotAt(midwife, "prenatal", prenatalDay));
  check("a midwife books prenatal", booksPrenatal.status === 201, JSON.stringify(booksPrenatal.body));

  const second = await book(bhw, residents[0], "bp_checking", dayAhead(2, 2), await slotAt(bhw, "bp_checking", dayAhead(2, 2)));
  check("one unfinished appointment", second.status === 409 && second.body.code === "DUPLICATE_BOOKING", JSON.stringify(second.body));

  const waiting = await Appointment.create({ resident: residents[2].user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6, automaticReason: "resident_service_request", automationActiveKey: `request:${residents[2].user._id}:general_checkup` });
  const claimed = await book(doctor, residents[2], "general_checkup", day, await slotAt(doctor, "general_checkup", day));
  const claimedRows = await rowsOf(residents[2]);
  check("a pending request is used up", claimed.status === 201 && claimedRows.length === 1 && String(claimedRows[0]._id) === String(waiting._id) && claimedRows[0].status === "confirmed", JSON.stringify(claimed.body));

  const contested = await slotAt(bhw, "bp_checking", day);
  const race = await Promise.all([book(bhw, residents[3], "bp_checking", day, contested), book(bhw, residents[4], "bp_checking", day, contested)]);
  check("two staff, one time", race.map((r) => r.status).sort().join() === "201,409", JSON.stringify(race.map((r) => r.body)));
  const free = await slotAt(bhw, "bp_checking", day);
  const taps = await Promise.all([book(bhw, residents[5], "bp_checking", day, free), book(bhw, residents[5], "bp_checking", day, free)]);
  check("a double tap books once", taps.map((r) => r.status).sort().join() === "201,409" && (await rowsOf(residents[5])).length === 1, JSON.stringify(taps.map((r) => r.body)));

  console.log("\nRefusals");
  const todayKey = dayKeyOf(today());
  check("today is refused", (await book(bhw, residents[6], "bp_checking", todayKey, `${todayKey}T15:00:00+08:00`)).status === 409);
  const offGrid = await book(bhw, residents[6], "bp_checking", day, `${day}T12:00:00+08:00`);
  check("a time off the list is refused", offGrid.status === 409 && offGrid.body.code === "SLOT_UNAVAILABLE", JSON.stringify(offGrid.body));
  check("a holiday is refused", (await book(bhw, residents[6], "bp_checking", holidayKey, `${holidayKey}T08:00:00+08:00`)).status === 409);
  check("no date or time", (await book(bhw, residents[6], "bp_checking", "", "")).status === 400);
  check("no reason", (await book(bhw, residents[6], "bp_checking", day, free, { description: "  " })).status === 400);
  check("another line is refused", (await book(doctor, residents[6], "bp_checking", day, free)).status === 403);
  check("a resident cannot", (await book(residents[6], residents[6], "bp_checking", day, free)).status === 403);
  await User.updateOne({ _id: residents[11].user._id }, { $set: { status: "pending" } });
  check("an unapproved account is refused", (await book(bhw, residents[11], "bp_checking", day, free)).status === 404);

  console.log("\nA mission made later");
  const laterKey = dayAhead(3, 3);
  const early = await book(doctor, residents[7], "general_checkup", laterKey, await slotAt(doctor, "general_checkup", laterKey));
  const bpSameDay = await book(bhw, residents[8], "bp_checking", laterKey, await slotAt(bhw, "bp_checking", laterKey));
  const mission = await MissionSchedule.create({ date: dayStartOf(laterKey), categories: [{ categoryKey: "general_checkup", durationMinutes: 15 }], createdBy: doctor.user._id });
  const holding = (await loadBookedForMission(mission._id)).map((item) => String(item._id));
  check("the doctor's time stays held", early.status === 201 && holding.includes(String(early.body.appointment?._id)));
  check("a BP visit does not hold mission time", bpSameDay.status === 201 && !holding.includes(String(bpSameDay.body.appointment?._id)));
  check("and it is not offered again", timesOf(await options(doctor, "general_checkup", laterKey))[0] === "08:15");

  console.log("\nThe mission arrives with a follow-up on the same day");
  const busyKey = dayAhead(4, 3);
  const at = (key, clock) => new Date(`${key}T${clock}:00+08:00`);
  const kept = await book(doctor, residents[9], "general_checkup", busyKey, await slotAt(doctor, "general_checkup", busyKey));
  const followUp = await Appointment.create({ resident: residents[10].user._id, consultationType: "general_checkup", source: "doctor_follow_up", status: "confirmed", ageTier: 6, prioritySortKey: 6, scheduledProvider: doctor.user._id, assignedDurationMinutes: 15, slotStart: at(busyKey, "10:00"), slotEnd: at(busyKey, "10:15") });
  const short = await MissionSchedule.create({ date: dayStartOf(busyKey), morningStart: "08:00", morningEnd: "10:00", afternoonStart: "13:00", afternoonEnd: "13:00", categories: [{ categoryKey: "general_checkup", durationMinutes: 15 }], createdBy: doctor.user._id });
  await syncFollowUpsForMission(short.toObject());
  const staffRow = await Appointment.findById(kept.body.appointment?._id).lean();
  const movedRow = await Appointment.findById(followUp._id).lean();
  check("the staff booking joins the mission at its own time", String(staffRow?.missionSchedule) === String(short._id) && staffRow.slotStart.getTime() === at(busyKey, "08:00").getTime(), JSON.stringify(staffRow));
  check("the follow-up is not put on top of it", movedRow.slotStart >= staffRow.slotEnd, movedRow.slotStart.toISOString());

  const removed = await request(`/mission-schedule/${short._id}`, { method: "DELETE", token: doctor.token });
  const afterRemoval = await Appointment.findById(staffRow._id).lean();
  check("removing the mission keeps the date staff chose", removed.status === 200 && afterRemoval.status === "confirmed" && !afterRemoval.missionSchedule && afterRemoval.slotStart.getTime() === staffRow.slotStart.getTime(), JSON.stringify({ removed: removed.body, afterRemoval }));

  console.log("\nA free time stays bookable");
  const shiftKey = dayAhead(5, 3);
  const later = await slotAt(doctor, "general_checkup", shiftKey, 3);
  const person = [];
  for (let i = 0; i < 4; i += 1) person.push(await createUser("resident"));
  await book(doctor, person[0], "consultation", shiftKey, await slotAt(doctor, "consultation", shiftKey));
  const stillFree = await book(doctor, person[1], "general_checkup", shiftKey, later);
  check("an earlier, longer booking does not refuse it", stillFree.status === 201, JSON.stringify(stillFree.body));

  console.log("\nRequests the system raised");
  const referral = await Appointment.create({ resident: person[2].user._id, consultationType: "consultation", status: "pending", source: "auto_referral", ageTier: 6, prioritySortKey: 6 });
  await book(doctor, person[2], "consultation", shiftKey, await slotAt(doctor, "consultation", shiftKey));
  const referralRow = await Appointment.findById(referral._id).lean();
  check("a claimed one stays tied to its care plan", referralRow.status === "confirmed" && referralRow.source === "auto_referral", JSON.stringify(referralRow));

  console.log("\nThe resident asks for another time");
  const own = await book(doctor, person[3], "general_checkup", shiftKey, await slotAt(doctor, "general_checkup", shiftKey));
  const asked = await request(`/appointments/${own.body.appointment?._id}/reschedule`, { method: "PATCH", token: person[3].token, body: {} });
  const ownRow = await Appointment.findById(own.body.appointment?._id).lean();
  check("it is an ordinary request again", asked.status === 200 && ownRow.source !== "staff_booked", JSON.stringify({ asked: asked.body, source: ownRow.source, status: ownRow.status }));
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
