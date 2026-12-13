"use strict";

// Staff manage their own line: move a visit, decline it with a reason, and never
// overwrite a change someone else made first. Every person is invented.

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");

const iso = (date) => new Date(date).toISOString();
const MONDAY = upcomingDateKey(1, 1);
const TUESDAY = upcomingDateKey(2, 1);
const SUNDAY = upcomingDateKey(0, 1);
const REASON = "The nurse is away that morning";

const run = async ({ request }, check) => {
  await Appointment.init();
  const bhw = await createUser("bhw");
  const midwife = await createUser("midwife");
  const resident = async () => {
    const person = await createUser("resident");
    await User.updateOne({ _id: person.user._id }, { $set: { preConsultationStatus: "completed" } });
    return person;
  };

  const visit = async (who, date, time, extra = {}) => {
    const slotStart = localAt(date, time);
    return Appointment.create({
      resident: who.user._id, consultationType: "bp_checking", status: "confirmed", ageTier: 6, prioritySortKey: 6,
      slotStart, slotEnd: new Date(slotStart.getTime() + 600000), immunizationSlotKey: `bp_checking:${iso(slotStart)}`, ...extra,
    });
  };
  const seen = (row) => ({ status: row.status, slotStart: row.slotStart ? iso(row.slotStart) : null });
  const decline = (row, staff, body) => request(`/appointments/${row._id}/reject`, { method: "PATCH", token: staff.token, body });
  const move = (row, staff, date, time, expected) =>
    request(`/appointments/${row._id}/reschedule`, { method: "PATCH", token: staff.token, body: { appointmentDate: date, slotStart: iso(localAt(date, time)), expected } });
  const reload = (row) => Appointment.findById(row._id).lean();

  console.log("\nReschedule");
  const ana = await resident();
  const booked = await visit(ana, MONDAY, "09:00");
  const options = await request(`/appointments/${booked._id}/reschedule-options?date=${TUESDAY}`, { token: bhw.token });
  check("a BHW reads the BP calendar for the visit", options.status === 200 && options.body.day?.slots?.length > 0, `${options.status} ${options.body.message}`);
  check("another line cannot", (await request(`/appointments/${booked._id}/reschedule-options`, { token: midwife.token })).status === 403);
  check("another line cannot move it", (await move(booked, midwife, TUESDAY, "09:00", seen(booked))).status === 403);
  check("a closed day is refused", (await move(booked, bhw, SUNDAY, "09:00", seen(booked))).status === 400);

  const moved = await move(booked, bhw, TUESDAY, "09:00", seen(booked));
  const after = await reload(booked);
  check("a BHW moves it to an open time", moved.status === 200 && after.status === "rescheduled" && iso(after.slotStart) === iso(localAt(TUESDAY, "09:00")), `${moved.status} ${moved.body.message}`);
  check("the old time is kept in the history", after.schedulingHistory.some((entry) => iso(entry.fromStart) === iso(booked.slotStart) && String(entry.actor) === String(bhw.user._id)));
  check("the status history records who moved it", after.statusHistory.some((entry) => entry.status === "rescheduled" && String(entry.changedBy) === String(bhw.user._id)));
  check("the resident is told", (await Notification.countDocuments({ recipient: ana.user._id, type: "appointment_rescheduled", appointment: booked._id })) === 1);
  check("a screen that still shows the old time is refused", (await move(booked, bhw, TUESDAY, "10:00", seen(booked))).status === 409);
  check("moving to the same time is refused", (await move(booked, bhw, TUESDAY, "09:00", seen(after))).status === 409);

  const ben = await resident();
  const cara = await resident();
  const bens = await visit(ben, MONDAY, "10:00");
  const caras = await visit(cara, MONDAY, "10:10");
  check("a taken time is refused", (await move(bens, bhw, TUESDAY, "09:00", seen(bens))).status === 409);
  const race = await Promise.all([move(bens, bhw, TUESDAY, "11:00", seen(bens)), move(caras, bhw, TUESDAY, "11:00", seen(caras))]);
  check("two visits moved to one time: only one gets it", race.map((r) => r.status).sort().join() === "200,409", race.map((r) => `${r.status} ${r.body.message}`).join(" | "));

  console.log("\nDecline");
  const dee = await resident();
  const dees = await visit(dee, MONDAY, "11:00");
  check("a reason is required", (await decline(dees, bhw, { expected: seen(dees) })).status === 400);
  check("blank counts as none", (await decline(dees, bhw, { reason: "   ", expected: seen(dees) })).status === 400);
  check("another line cannot decline it", (await decline(dees, midwife, { reason: REASON })).status === 403);
  check("a stale screen is refused", (await decline(dees, bhw, { reason: REASON, expected: { status: "pending", slotStart: null } })).status === 409);
  const declined = await decline(dees, bhw, { reason: REASON, expected: seen(dees) });
  const gone = await reload(dees);
  check("a BHW declines a booked BP visit", declined.status === 200 && gone.status === "declined" && gone.declineReason === REASON, `${declined.status} ${declined.body.message}`);
  check("its old time stays in the history", gone.schedulingHistory.some((entry) => entry.fromStart && iso(entry.fromStart) === iso(dees.slotStart)));
  const told = await Notification.findOne({ recipient: dee.user._id, type: "appointment_declined" }).lean();
  check("the resident is told why", Boolean(told) && told.body.includes(REASON), told?.body);
  await new Promise((resolve) => setTimeout(resolve, 150));
  const log = await SystemLog.findOne({ action: "APPOINTMENT_REJECTED", resourceId: String(dees._id) }).lean();
  check("the audit entry does not copy the reason", Boolean(log) && !JSON.stringify(log).includes(REASON));

  const eli = await resident();
  const elis = await visit(eli, MONDAY, "11:10");
  const twice = await Promise.all([decline(elis, bhw, { reason: REASON }), decline(elis, bhw, { reason: REASON })]);
  check("two taps decline once", twice.every((r) => r.status === 200) && (await Notification.countDocuments({ recipient: eli.user._id, type: "appointment_declined" })) === 1, JSON.stringify(twice.map((r) => r.status)));

  const baby = await resident();
  const vaccine = await visit(baby, MONDAY, "11:20", { consultationType: "immunization", childName: "Test child", immunizationSlotKey: null });
  check("a vaccine visit cannot be declined", (await decline(vaccine, midwife, { reason: REASON })).status === 400);
  check("a vaccine visit cannot be moved", (await move(vaccine, midwife, TUESDAY, "09:00", seen(vaccine))).status === 400);

  console.log("\nOne unfinished appointment per resident");
  const fay = await resident();
  await visit(fay, MONDAY, "13:00");
  const second = await request("/appointments", { method: "POST", token: fay.token, body: { consultationType: "general_checkup", description: "Test request", requestKey: "one-open-request" } });
  check("a second request is refused", second.status === 409 && second.body.code === "DUPLICATE_BOOKING", `${second.status} ${second.body.message}`);
  const walkIn = (who, body) => request("/appointments/walk-in", { method: "POST", token: bhw.token, body: { residentId: String(who.user._id), consultationType: "bp_checking", ...body } });
  const blocked = await walkIn(fay, { description: "Dizzy this morning" });
  check("so is a walk-in, naming what is in the way", blocked.status === 409 && /BP Checking/.test(blocked.body.message), `${blocked.status} ${blocked.body.message}`);

  console.log("\nWalk-in");
  const gil = await resident();
  check("a reason for visit is required", (await walkIn(gil, {})).status === 400);
  const added = await walkIn(gil, { description: "Dizzy this morning" });
  const [row] = await Appointment.find({ resident: gil.user._id }).lean();
  check("the reason is saved on the visit", added.status === 201 && row.description === "Dizzy this morning", `${added.status} ${added.body.message}`);
  check("the resident is told they are in the line", (await Notification.countDocuments({ recipient: gil.user._id, appointment: row?._id })) >= 1);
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
