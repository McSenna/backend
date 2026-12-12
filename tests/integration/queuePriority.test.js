"use strict";

// Staff move a patient to the front; the patient already in the room is never interrupted.

const { createChecker, startHarness, createUser, startOfToday, DAY_MS, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const SystemLog = require("../../models/SystemLog");

const run = async ({ request }, check) => {
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const admin = await createUser("admin");
  const residents = [];
  for (let i = 0; i < 4; i += 1) residents.push(await createUser("resident"));

  const today = (minutes) => new Date(startOfToday().getTime() + minutes * 60 * 1000);
  const visit = (who, slotStart, extra = {}) =>
    Appointment.create({ resident: who.user._id, consultationType: "general_checkup", status: "confirmed", slotStart, slotEnd: new Date(slotStart.getTime() + 15 * 60 * 1000), ageTier: 6, prioritySortKey: 6, ...extra });
  const load = (row) => Appointment.findById(row._id).lean();
  const mark = (row, level, who = doctor) => request(`/appointments/${row._id}/priority`, { method: "PATCH", token: who.token, body: { level } });

  const room = await visit(residents[0], today(8 * 60), { status: "processing", checkedInAt: today(7 * 60) });
  const early = await visit(residents[1], today(9 * 60), { checkedInAt: today(8 * 60) });
  const late = await visit(residents[2], today(11 * 60));
  const tomorrow = await visit(residents[3], new Date(today(9 * 60).getTime() + DAY_MS));

  console.log("\nWho may mark");
  check("another line's clinician cannot", (await mark(late, "priority", midwife)).status === 403);
  check("a resident cannot", (await mark(late, "priority", residents[2])).status === 403);
  check("an admin cannot", (await mark(late, "priority", admin)).status === 403);
  check("only a visit booked today", (await mark(tomorrow, "priority")).status === 409);
  check("only a visit still waiting", (await mark(room, "priority")).status === 409);
  check("an unknown level is refused", (await mark(late, "urgent")).status === 400);

  console.log("\nPriority");
  const marked = await mark(late, "priority");
  let row = await load(late);
  check("it is saved", marked.status === 200 && row.callPriority === "priority", JSON.stringify(marked.body));
  check("and checks nobody in", !row.checkedInAt);

  console.log("\nEmergency");
  const emergency = await mark(late, "emergency");
  row = await load(late);
  check("marks the patient as here", emergency.status === 200 && row.callPriority === "emergency" && Boolean(row.checkedInAt));
  check("does not interrupt the patient in the room", (await load(room)).status === "processing" && row.status === "confirmed");
  const overview = await request("/appointments/overview", { token: doctor.token });
  const ranks = Object.fromEntries(overview.body.schedule.map((item) => [item._id, item.callRank]));
  check("goes ahead of an earlier checked-in patient", ranks[String(late._id)] === 1 && ranks[String(early._id)] === 2, JSON.stringify(ranks));

  console.log("\nClearing and audit");
  await mark(late, null);
  row = await load(late);
  check("the mark can be removed", !row.callPriority);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const logs = await SystemLog.find({ action: "APPOINTMENT_PRIORITY_CHANGED", resourceId: String(late._id) }).lean();
  check("each change is audited", logs.length === 3, String(logs.length));
  check("with no names", !JSON.stringify(logs).includes(residents[2].user.fullname));

  console.log("\nA free room");
  await Appointment.updateOne({ _id: room._id }, { $set: { status: "completed", completedAt: new Date() } });
  await mark(late, "emergency");
  check("the next patient is called, the emergency first", (await load(late)).status === "processing" && (await load(early)).status === "confirmed");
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
