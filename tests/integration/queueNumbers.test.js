"use strict";

// Every confirmed visit holds one number per day and service line.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const h = require("./helpers/followUpHarness");
const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const QueueCounter = require("../../models/QueueCounter");
const { fillMissingQueueNumbers } = require("../../services/queueNumber/assign");
const { releaseAllAppointments } = require("../../services/mission/missionRebooking");
const { recordImmunizationConfirmation } = require("../../services/immunization/confirmationNotice");

const run = async ({ request }, check) => {
  await Promise.all([Appointment.init(), QueueCounter.init()]);
  const doctor = await createUser("doctor");
  const resident = await createUser("resident");
  const [d1, d2, d3, d4] = h.workdays();
  const at = (day, time) => new Date(`${day}T${time}:00+08:00`);
  const book = (day, time, consultationType = "general_checkup", extra = {}) =>
    Appointment.create({ resident: resident.user._id, consultationType, status: "confirmed", slotStart: at(day, time), slotEnd: at(day, time), ageTier: 6, prioritySortKey: 6, ...extra });
  const numberOf = async (row) => (await Appointment.findById(row._id).lean()).queueNumber ?? null;

  console.log("\nOne line, one day");
  const [a, b, c] = [await book(d1, "08:00"), await book(d1, "09:00"), await book(d1, "08:30", "consultation")];
  check("numbered in the order they were confirmed", (await numberOf(a)) === 1 && (await numberOf(b)) === 2 && (await numberOf(c)) === 3, JSON.stringify([await numberOf(a), await numberOf(b), await numberOf(c)]));
  const prenatal = await book(d1, "13:00", "prenatal");
  const shot = await book(d1, "08:00", "immunization");
  check("the midwife line starts at 1 and is shared", (await numberOf(prenatal)) === 1 && (await numberOf(shot)) === 2);

  console.log("\nChanges");
  a.slotStart = at(d1, "10:00");
  await a.save();
  check("a new time the same day keeps the number", (await numberOf(a)) === 1);
  a.slotStart = at(d2, "08:00");
  await a.save();
  check("another day gets that day's next number", (await numberOf(a)) === 1 && (await Appointment.findById(a._id).lean()).queueKey === `${d2}:doctor`);
  b.status = "cancelled";
  await b.save();
  check("cancelling retires the number", (await numberOf(b)) === null);
  check("and it is not handed out again", (await numberOf(await book(d1, "11:00"))) === 4);
  c.status = "completed";
  await c.save();
  check("completing keeps it", (await numberOf(c)) === 3);
  const declined = await book(d1, "11:30");
  declined.status = "declined";
  await declined.save();
  check("declining clears it", (await numberOf(declined)) === null);

  console.log("\nOther write paths");
  const waiting = await Appointment.create({ resident: resident.user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6 });
  check("a request holds no number", (await numberOf(waiting)) === null);
  const claimed = await Appointment.findOneAndUpdate(
    { _id: waiting._id },
    { $set: { status: "confirmed", slotStart: at(d3, "08:00"), slotEnd: at(d3, "08:20") } },
    { returnDocument: "after" }
  );
  check("a queue claim is numbered and returns the number", claimed.queueNumber === 1 && (await numberOf(waiting)) === 1, String(claimed.queueNumber));
  const mission = await h.missionOn(doctor, d3);
  await Appointment.updateOne({ _id: waiting._id }, { $set: { missionSchedule: mission._id } });
  await releaseAllAppointments(mission._id);
  check("returning to the queue clears it", (await numberOf(waiting)) === null);

  await Appointment.collection.insertOne({ resident: resident.user._id, consultationType: "general_checkup", status: "confirmed", slotStart: at(d3, "09:00"), slotEnd: at(d3, "09:20"), ageTier: 6, prioritySortKey: 6, createdAt: new Date() });
  const filled = await fillMissingQueueNumbers();
  const old = await Appointment.findOne({ slotStart: at(d3, "09:00") }).lean();
  check("older visits are numbered by the worker", filled.filled === 1 && filled.failed === 0 && old.queueNumber === 2, JSON.stringify([filled, old.queueNumber]));

  console.log("\nMany at once");
  const results = await Promise.allSettled(
    Array.from({ length: 10 }, () =>
      mongoose.connection.transaction(async (session) => {
        await Appointment.create([{ resident: resident.user._id, consultationType: "consultation", status: "confirmed", slotStart: at(d4, "08:00"), slotEnd: at(d4, "08:20"), ageTier: 6, prioritySortKey: 6 }], { session });
      })
    )
  );
  const numbers = (await Appointment.find({ queueKey: `${d4}:doctor` }).lean()).map((row) => row.queueNumber).sort((x, y) => x - y);
  check("ten parallel confirmations get ten numbers", results.every((r) => r.status === "fulfilled") && numbers.join(",") === "1,2,3,4,5,6,7,8,9,10", JSON.stringify([numbers, results.find((r) => r.status === "rejected")?.reason?.message]));

  console.log("\nThe first number of a day, inside a transaction");
  const booking = () => ({ resident: resident.user._id, consultationType: "prenatal", status: "confirmed", slotStart: at(d3, "14:00"), slotEnd: at(d3, "14:20"), ageTier: 6, prioritySortKey: 6 });
  await mongoose.connection.transaction(async (session) => {
    await Appointment.create([booking()], { session });
    throw new Error("abandoned");
  }).catch(() => {});
  // A write beside an open transaction can wait on it, and it on the write.
  check("leaves nothing behind when the booking is abandoned", !(await QueueCounter.findOne({ key: `${d3}:midwife` })));
  await mongoose.connection.transaction(async (session) => {
    await Appointment.create([booking()], { session });
  });
  check("and starts at 1 when it is kept", (await Appointment.findOne({ queueKey: `${d3}:midwife` }).lean())?.queueNumber === 1);

  console.log("\nWho sees it");
  const today = await h.visitToday(resident);
  const mine = await request("/appointments/me", { token: resident.token });
  const own = mine.body.appointments.find((row) => row._id === String(today._id));
  check("the resident sees the number", own?.queueNumber >= 1 && !("queueKey" in own), JSON.stringify(own));
  const overview = await request("/appointments/overview", { token: doctor.token });
  check("staff see it on today's schedule", overview.body.schedule?.some((row) => row._id === String(today._id) && row.queueNumber === own.queueNumber), JSON.stringify(Object.keys(overview.body)));

  const fresh = await book(d1, "12:00", "immunization");
  await recordImmunizationConfirmation({ appointment: fresh, recipientId: resident.user._id, session: null });
  const notice = await Notification.findOne({ appointment: fresh._id }).lean();
  check("the immunization notice gives the same number", notice.body.includes(`Queue number: Q00${await numberOf(fresh)}.`), notice.body);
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
