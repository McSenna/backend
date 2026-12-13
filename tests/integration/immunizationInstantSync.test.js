"use strict";
// Appointments appear within seconds of a change that comes without a midwife
// save: the schedule is verified, a mother's account is linked or unlinked, a
// baby is registered. Nothing waits for the 15-minute job. Every person here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const Baby = require("../../models/Baby");
const User = require("../../models/User");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const Dose = require("../../models/ImmunizationDose");
const Notification = require("../../models/Notification");
const MedicalRecord = require("../../models/MedicalRecord");
const BookingLock = require("../../models/BookingLock");
const { ensureInitialSchedule } = require("../../services/immunization/registry");
const { startImmunizationInstantSync } = require("../../services/immunization/instantSync");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const waitFor = async (check, label, ms = 8000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(100);
  }
  assert.fail(`timed out: ${label}`);
};
const openVisits = (babyId) => Appointment.countDocuments({ immunizationBabyId: babyId, source: "auto_immunization", status: "confirmed" });

(async () => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  let stop = null;
  try {
    await mongoose.connect(repl.getUri());
    await Promise.all([Baby, User, Schedule, Appointment, Dose, Notification, MedicalRecord, BookingLock].map((model) => model.init()));
    const schedule = await ensureInitialSchedule();
    stop = startImmunizationInstantSync();
    await sleep(500);
    await User.collection.insertOne({_id:new mongoose.Types.ObjectId(),fullname:'Synthetic available midwife',email:'scheduler-midwife@example.test',role:'midwife',status:'active'});
    const creator = new mongoose.Types.ObjectId();
    const born = addDays(todayManila(), -20);

    // A baby registered while the schedule is unverified: nothing is booked.
    const motherA = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id: motherA, email: "instant.a@example.test", fullname: "Fictional mother A", role: "resident", verified: true, status: "active", verificationMethod: "master_list", masterResidentId: "INSTANT-A" });
    const first = await Baby.create({ motherMasterResidentId: "INSTANT-A", name: "Fictional baby A", dateOfBirth: born, scheduleVersion: schedule.version, createdBy: creator, requestKey: "instant-a" });
    await sleep(1000);
    assert.equal(await openVisits(first._id), 0, "unverified schedule books nothing");

    // Verifying the schedule books at once.
    await Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    await waitFor(async () => (await openVisits(first._id)) === 1, "booked after the schedule is verified");

    // A baby registered once the schedule is active is booked at once.
    const second = await Baby.create({ motherMasterResidentId: "INSTANT-A", name: "Fictional baby A2", dateOfBirth: born, scheduleVersion: schedule.version, createdBy: creator, requestKey: "instant-a2" });
    await waitFor(async () => (await openVisits(second._id)) === 1, "booked on registration");

    // A mother whose account is linked later: booked when the link is saved.
    const motherB = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id: motherB, email: "instant.b@example.test", fullname: "Fictional mother B", role: "resident", verified: true, status: "active", verificationMethod: "email" });
    const third = await Baby.create({ motherMasterResidentId: "INSTANT-B", name: "Fictional baby B", dateOfBirth: born, scheduleVersion: schedule.version, createdBy: creator, requestKey: "instant-b" });
    await sleep(1000);
    assert.equal(await openVisits(third._id), 0, "no verified account, no visit");
    await User.updateOne({ _id: motherB }, { $set: { masterResidentId: "INSTANT-B", verificationMethod: "admin_review" } });
    await waitFor(async () => (await openVisits(third._id)) === 1, "booked after the account is linked");

    // Unlinking withdraws the visit at once.
    await User.updateOne({ _id: motherB }, { $unset: { masterResidentId: "" } });
    await waitFor(async () => (await openVisits(third._id)) === 0, "withdrawn after the account is unlinked");

    // A rename carries to the visit; the sync's own revision writes cause no loop.
    await Baby.updateOne({ _id: first._id }, { $set: { name: "Fictional baby renamed" } });
    await waitFor(async () => (await Appointment.findOne({ immunizationBabyId: first._id, status: "confirmed" }).lean())?.childName === "Fictional baby renamed", "rename reaches the visit");
    const revision = (await Baby.findById(first._id).lean()).revision;
    await sleep(1500);
    assert.equal((await Baby.findById(first._id).lean()).revision, revision, "no sync loop");
    assert.equal(await openVisits(first._id), 1, "still one visit");

    console.log("Instant immunization appointment sync passed");
  } finally {
    if (stop) await stop();
    await mongoose.disconnect();
    await repl.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
