"use strict";
// Age-based automatic immunization appointments, with fixed dates and Monday to
// Friday as immunization days. Every person and baby here is invented.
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
require("../../models/MissionSchedule");
const { runImmunizationAppointmentSync } = require("../../services/immunization/automaticAppointments");
const { ensureInitialSchedule } = require("../../services/immunization/registry");
const { todayManila } = require("../../services/immunization/calendar");

const MON_FRI = [1, 2, 3, 4, 5];
const AUTO = "auto_immunization";
// 09:00 by default: inside the session, when a visit whose doses are all recorded may close (2026-11-26).
const at = (day, time = "09:00") => new Date(`${day}T${time}:00+08:00`);
const ALL_KEYS = ["bcg-1", "hepb-1", "penta-1", "opv-1", "pcv-1", "penta-2", "opv-2", "pcv-2", "penta-3", "opv-3", "pcv-3", "ipv-1", "ipv-2", "mmr-1", "mmr-2"];

(async () => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  try {
    await mongoose.connect(repl.getUri());
    await Promise.all([Baby, User, Schedule, Appointment, Dose, Notification, MedicalRecord].map((model) => model.init()));
    const schedule = await ensureInitialSchedule();
    await Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    assert.equal(schedule.vaccines.find((vaccine) => vaccine.key === "penta").minIntervalDays, 28, "intervals come from the schedule");
    const midwife = new mongoose.Types.ObjectId();
    await User.collection.insertOne({_id:midwife,fullname:'Synthetic midwife',email:'sync.midwife@example.test',role:'midwife',status:'active',verified:true});
    let count = 0;
    const mother = async () => {
      count += 1;
      const _id = new mongoose.Types.ObjectId();
      await User.collection.insertOne({ _id, email: `sync.${count}@example.test`, fullname: `Fictional mother ${count}`, role: "resident", verified: true, status: "active", verificationMethod: "master_list", masterResidentId: `SYNC-${count}` });
      return { _id, masterResidentId: `SYNC-${count}` };
    };
    const baby = async (dateOfBirth, parent) => {
      const owner = parent ?? (await mother());
      const doc = await Baby.create({ motherMasterResidentId: owner.masterResidentId, name: `Fictional baby ${count}`, dateOfBirth, scheduleVersion: schedule.version, createdBy: midwife, requestKey: `sync-${new mongoose.Types.ObjectId()}` });
      return Object.assign(doc, { owner });
    };
    const give = (b, doseKey, administeredOn) =>
      Dose.findOneAndUpdate(
        { babyId: b._id, doseKey },
        { $set: { state: "administered", workflowStatus: "completed", administeredOn, recordedBy: midwife, scheduleVersion: schedule.version }, $setOnInsert: { babyId: b._id, doseKey } },
        { upsert: true },
      );
    const sync = (b, day, options = {}) => runImmunizationAppointmentSync(b._id, { now: at(day), immunizationDays: MON_FRI, actorId: midwife, ...options });
    const rows = async (b) =>
      (await Appointment.find({ immunizationBabyId: b._id, source: AUTO }).sort({ createdAt: 1 }).lean()).map((row) => ({
        day: row.slotStart ? todayManila(row.slotStart) : null, status: row.status, keys: row.immunizationDoseKeys,
      }));
    const live = async (b) => (await rows(b)).filter((row) => ["confirmed", "rescheduled"].includes(row.status));
    const notices = (b) => Notification.countDocuments({ recipient: b.owner._id, type: "appointment_confirmed" });

    // Case 1, then the same sync twice in a row changes nothing.
    const a = await baby("2026-09-01");
    const twin = await baby("2026-09-01", a.owner);
    for (const b of [a, twin]) for (const key of ["bcg-1", "hepb-1"]) await give(b, key, "2026-09-01");
    let outcome = await sync(a, "2026-09-01");
    await sync(twin, "2026-09-01");
    assert.equal(outcome.state, "scheduled");
    assert.deepEqual(outcome.appointment.doses.map((dose) => `${dose.shortName} ${dose.doseNumber}`), ["Penta 1", "OPV 1", "PCV 1"]);
    assert.deepEqual(await live(a), [{ day: "2026-10-13", status: "confirmed", keys: ["penta-1", "opv-1", "pcv-1"] }]);
    const before = await Appointment.findOne({ immunizationBabyId: a._id }).lean();
    await sync(a, "2026-09-01");
    await sync(a, "2026-09-02");
    const after = await Appointment.findOne({ immunizationBabyId: a._id }).lean();
    assert.equal(String(after.updatedAt), String(before.updatedAt), "a repeat sync writes nothing");
    assert.equal(await notices(a), 2, "one booking notice per baby, not per run");

    // Saving three records one after another ends where saving them together does.
    for (const key of ["penta-1", "opv-1", "pcv-1"]) {
      await give(a, key, "2026-10-13");
      outcome = await sync(a, "2026-10-13");
      assert.equal((await live(a)).length, 1, "never more than one upcoming visit");
    }
    for (const key of ["penta-1", "opv-1", "pcv-1"]) await give(twin, key, "2026-10-13");
    await sync(twin, "2026-10-13");
    const expected = [
      { day: "2026-10-13", status: "completed", keys: ["penta-1", "opv-1", "pcv-1"] },
      { day: "2026-11-10", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] },
    ];
    assert.deepEqual(await rows(a), expected, "one by one");
    assert.deepEqual(await rows(twin), expected, "all at once");
    assert.equal(outcome.appointment.date, "2026-11-10", "case 2: the 10-week visit, not a week after the record");
    assert.equal(await MedicalRecord.countDocuments({ "serviceDetails.ledgerSummary": true, resident: a.owner._id }), 2, "each attended visit gets its record");
    assert.equal(await Dose.countDocuments({ babyId: a._id }), 5, "booking never records a dose");

    // Editing a given date moves the visit; the first edit only changes its dose list.
    await Dose.updateOne({ babyId: a._id, doseKey: "penta-1" }, { $set: { administeredOn: "2026-10-20" } });
    await sync(a, "2026-10-20");
    assert.deepEqual(await live(a), [{ day: "2026-11-10", status: "confirmed", keys: ["opv-2", "pcv-2"] }]);
    for (const key of ["opv-1", "pcv-1"]) {
      await Dose.updateOne({ babyId: a._id, doseKey: key }, { $set: { administeredOn: "2026-10-20" } });
      await sync(a, "2026-10-20");
    }
    assert.deepEqual(await live(a), [{ day: "2026-11-17", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] }]);
    assert.ok((await notices(a)) >= 3, "the parent hears about the new date");

    // Deleting (voiding) a record updates the visit; restoring it puts it back.
    await Dose.updateOne({ babyId: a._id, doseKey: "penta-1" }, { $set: { state: "void" }, $unset: { administeredOn: "" } });
    await sync(a, "2026-10-21");
    assert.deepEqual(await live(a), [{ day: "2026-10-21", status: "confirmed", keys: ["penta-1"] }], "a passed due date goes to today when today is an immunization day with open positions");
    await give(a, "penta-1", "2026-10-20");
    await sync(a, "2026-10-21");
    assert.deepEqual(await live(a), [{ day: "2026-11-17", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] }]);

    // Case 4: given 10-13, entered Fri 11-20 before the session: overdue, so that same day.
    const late = await baby("2026-09-01");
    for (const [key, on] of [["bcg-1", "2026-09-01"], ["hepb-1", "2026-09-01"], ["penta-1", "2026-10-13"], ["opv-1", "2026-10-13"], ["pcv-1", "2026-10-13"]]) await give(late, key, on);
    await sync(late, "2026-11-20");
    assert.deepEqual(await live(late), [{ day: "2026-11-20", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] }]);
    // On that catch-up day, recording the doses one by one still completes one visit.
    for (const key of ["penta-2", "opv-2", "pcv-2"]) {
      await give(late, key, "2026-11-20");
      await sync(late, "2026-11-20", { now: at("2026-11-20", "08:05") });
    }
    assert.deepEqual((await rows(late)).filter((row) => row.status === "completed"), [{ day: "2026-11-20", status: "completed", keys: ["penta-2", "opv-2", "pcv-2"] }]);

    // Entered after the session's last position: that day is over, so the next immunization day.
    const evening = await baby("2026-09-01");
    for (const [key, on] of [["bcg-1", "2026-09-01"], ["hepb-1", "2026-09-01"], ["penta-1", "2026-10-13"], ["opv-1", "2026-10-13"], ["pcv-1", "2026-10-13"]]) await give(evening, key, on);
    await sync(evening, "2026-11-20", { now: at("2026-11-20", "13:00") });
    assert.deepEqual(await live(evening), [{ day: "2026-11-23", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] }]);

    // Case 3: a late starter.
    const starter = await baby("2026-05-01");
    for (const key of ["bcg-1", "hepb-1"]) await give(starter, key, "2026-05-01");
    for (const key of ["penta-1", "opv-1", "pcv-1", "ipv-1"]) await give(starter, key, "2026-11-25");
    await sync(starter, "2026-11-25");
    assert.deepEqual(await live(starter), [{ day: "2026-12-23", status: "confirmed", keys: ["penta-2", "opv-2", "pcv-2"] }]);

    // Case 6: a finished schedule books nothing.
    const done = await baby("2025-09-01");
    for (const key of ALL_KEYS) await give(done, key, "2026-09-01");
    assert.equal((await sync(done, "2026-11-25")).state, "complete");
    assert.deepEqual(await rows(done), []);

    // A manually booked visit and a past automatic visit are never touched.
    const manual = await Appointment.create({ resident: late.owner._id, consultationType: "immunization", immunizationBabyId: late._id, status: "confirmed", ageTier: 0, prioritySortKey: 0, slotStart: at("2026-12-01", "09:00"), slotEnd: at("2026-12-01", "09:10") });
    const noShow = await baby("2026-09-01");
    for (const key of ["bcg-1", "hepb-1"]) await give(noShow, key, "2026-09-01");
    await sync(noShow, "2026-09-01");
    const missed = await Appointment.findOne({ immunizationBabyId: noShow._id }).lean();
    await sync(noShow, "2026-10-15");
    await sync(late, "2026-11-24");
    assert.equal(String((await Appointment.findById(manual._id).lean()).updatedAt), String(manual.updatedAt), "manual visit untouched");
    assert.equal(String((await Appointment.findById(missed._id).lean()).updatedAt), String(missed.updatedAt), "past visit untouched");
    assert.deepEqual((await live(noShow)).map((row) => row.day), ["2026-10-13", "2026-10-15"], "the past visit stays, one upcoming visit is booked, that same day before the session");

    // No verified account: the upcoming visit is withdrawn and nothing new is booked.
    await User.updateOne({ _id: noShow.owner._id }, { $set: { verificationMethod: "email" } });
    assert.equal((await sync(noShow, "2026-10-15")).state, "no_account");
    assert.equal((await Appointment.findOne({ immunizationBabyId: noShow._id, slotStart: null }).lean()).cancelReason, "Verified account link unavailable");
    // A corrected account link gets the visit; the old account never sees it again.
    const replacement = new mongoose.Types.ObjectId();
    await User.updateOne({ _id: noShow.owner._id }, { $unset: { masterResidentId: "" } });
    await User.collection.insertOne({ _id: replacement, email: "sync.replacement@example.test", fullname: "Fictional corrected account", role: "resident", verified: true, status: "active", verificationMethod: "admin_review", masterResidentId: noShow.owner.masterResidentId });
    assert.equal((await sync(noShow, "2026-10-15")).state, "scheduled");
    const relinked = await Appointment.find({ immunizationBabyId: noShow._id, status: "confirmed", slotStart: { $gte: at("2026-10-15") } }).lean();
    assert.deepEqual(relinked.map((row) => String(row.resident)), [String(replacement)]);

    // A parent's cancellation is respected until a clinical record changes.
    const declined = await baby("2026-09-01");
    await sync(declined, "2026-09-01");
    await Appointment.updateOne({ immunizationBabyId: declined._id }, { $set: { status: "cancelled", immunizationCancellationOrigin: "resident", slotStart: null, slotEnd: null, immunizationSlotKey: null } });
    assert.equal((await sync(declined, "2026-09-02")).state, "parent_cancelled");
    await give(declined, "bcg-1", "2026-09-01");
    assert.equal((await sync(declined, "2026-09-02")).state, "scheduled", "a new record books again");

    // Concurrent runs for one baby leave one visit.
    const raced = await baby("2026-09-01");
    await Promise.all([sync(raced, "2026-09-01"), sync(raced, "2026-09-01"), sync(raced, "2026-09-01")]);
    assert.equal((await live(raced)).length, 1);

    // The configured immunization day (Thursday) when none is injected.
    const thursday = await baby("2026-09-01");
    for (const key of ["bcg-1", "hepb-1"]) await give(thursday, key, "2026-09-01");
    await runImmunizationAppointmentSync(thursday._id, { now: at("2026-09-01") });
    assert.deepEqual((await live(thursday)).map((row) => row.day), ["2026-10-15"]);

    // A prior resident service request is fulfilled by the program appointment,
    // with the original request retained as history rather than left pending.
    const requested = await baby("2026-09-01");
    const placeholder = await Appointment.create({resident:requested.owner._id,consultationType:'immunization',status:'pending',ageTier:4,prioritySortKey:4,automaticReason:'resident_service_request',requestedImmunizationBabyId:requested._id,bookingRequestKey:'immunization-handoff-test',automationActiveKey:`request:${requested.owner._id}:immunization`});
    const handed=await sync(requested,"2026-09-01");
    const fulfilled=await Appointment.findById(placeholder._id);
    assert.equal(fulfilled.status,'cancelled');assert.equal(String(fulfilled.supersededBy),handed.appointment._id);
    assert.equal(fulfilled.automationActiveKey,undefined);
    const assigned=await Appointment.findById(handed.appointment._id);
    assert.ok(assigned.slotStart.getHours()>=8 && assigned.slotEnd.getHours()<=11,'assigned immunization time ends by 11 AM');

    // Nothing books before the health center verifies the schedule.
    await Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "pending_verification" } });
    const unverified = await baby("2026-09-01");
    assert.equal((await sync(unverified, "2026-09-01")).state, "unverified");
    assert.deepEqual(await rows(unverified), []);
    await Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "active" } });

    console.log("Age-based immunization appointment sync passed");
  } finally {
    await mongoose.disconnect();
    await repl.stop();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
