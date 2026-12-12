"use strict";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const User = require("../../models/User");
const Notification = require("../../models/Notification");
const { runImmunizationReminders } = require("../../services/immunization/reminderWorker");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const Reminder = require("../../models/ImmunizationReminder");
const { presentProtectedNotifications, mapToNotificationItem } = require("../../services/notification/notificationPresenter");

(async () => {
  const repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  try {
    await mongoose.connect(repl.getUri());
    await Promise.all([User.init(), Baby.init(), Dose.init(), Schedule.init(), Notification.init(), Reminder.init()]);
    await User.collection.insertOne({_id:new mongoose.Types.ObjectId(),fullname:'Synthetic available midwife',email:'scheduler-midwife@example.test',role:'midwife',status:'active'});
    const bookedAt = new Date("2026-10-23T00:00:00Z");
    const now = new Date("2026-10-28T00:00:00Z");
    const recipient = new mongoose.Types.ObjectId();
    const babyId = new mongoose.Types.ObjectId();
    await User.collection.insertOne({ _id: recipient, fullname: "Test Mother", email: "reminders@example.test", role: "resident", status: "active", verified: true, verificationMethod: "master_list", masterResidentId: "MOTHER-1", immunizationRemindersEnabled: true });
    await Baby.collection.insertOne({ _id: babyId, name: "Test Baby", dateOfBirth: "2026-10-23", motherMasterResidentId: "MOTHER-1", scheduleVersion: "test-v1", revision: 0, createdBy:recipient, requestKey:"test-birth-a" });
    await Schedule.collection.insertOne({ version: "test-v1", title: "Test schedule", source: "Verified clinical source", effectiveOn: "2026-01-01", activationStatus: "active", dueWindowDays: 7, reminderDays: [7,1,0], slots: [{ key: "birth", label: "Birth", days: 0 }], vaccines: [{ key: "vaccine-a", name: "Vaccine A", disease: "A", route: "ID", doses: [{ key: "a1", label: "First", slot: "birth" }] }, { key: "vaccine-b", name: "Vaccine B", disease: "B", route: "ID", doses: [{ key: "a2", label: "First", slot: "birth" }] }] });
    // The baby's birth doses are booked from the schedule first (Thu 10-29); reminders follow that visit.
    await runImmunizationReminders({ now: bookedAt });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 0, "no reminder on the booking day");
    await Promise.all([runImmunizationReminders({ now }), runImmunizationReminders({ now })]);
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 1, "parallel workers group same-day doses once");
    let notice = await Notification.findOne({ type: "immunization_reminder" }).lean();
    assert.ok(!JSON.stringify(mapToNotificationItem(notice)).includes("Test Baby"), "realtime preview contains no health detail");
    let protectedRows = await presentProtectedNotifications([notice], recipient);
    assert.equal(protectedRows[0].immunizationDetail.babyName, "Test Baby");
    assert.equal(protectedRows[0].immunizationDetail.vaccines.length, 2);
    await runImmunizationReminders({ now });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 1, "repeat evaluation does not duplicate");
    await User.updateOne({ _id: recipient }, { $unset: { masterResidentId: "" } });
    protectedRows = await presentProtectedNotifications([notice], recipient);
    assert.ok(!protectedRows[0].immunizationBabyId && !protectedRows[0].immunizationDetail, "unlink immediately suppresses protected detail before the next worker tick");
    await runImmunizationReminders({ now });
    assert.equal(await Reminder.countDocuments({ status: "cancelled" }), 1);
    await User.updateOne({ _id: recipient }, { $set: { masterResidentId: "MOTHER-1" } });
    await runImmunizationReminders({ now });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 1, "unlink and relink cannot redeliver an existing visit/stage");

    // Unlinking cancelled the visit and relinking booked it again just now, which holds back
    // lead-time reminders for a day. Date that booking back so this step checks reminders alone.
    await require("../../models/Appointment").updateMany({ immunizationBabyId: babyId }, { $set: { assignedAt: bookedAt } });
    await Dose.collection.insertOne({babyId,doseKey:"a1",state:"administered",administeredOn:"2026-10-23",revision:1});
    await require("../../services/immunization/reminderWorker").cancelPendingForBaby(babyId);
    await runImmunizationReminders({now});
    notice = await Notification.findOne({ type: "immunization_reminder" }).lean();
    protectedRows = await presentProtectedNotifications([notice],recipient);
    assert.deepEqual(protectedRows[0].immunizationDetail.vaccines.map(v=>v.key),["a2"],"remaining due vaccine retains a live notice after another dose is saved");
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }),1,"refreshes original notice without another delivery");
    await Dose.deleteMany({});
    await Notification.deleteMany({ type: "immunization_reminder" }); await Reminder.deleteMany({});
    const originalUpdate = Notification.updateOne;
    Notification.updateOne = function failStorage() { throw new Error("injected transient storage failure"); };
    try { await runImmunizationReminders({ now }); } finally { Notification.updateOne = originalUpdate; }
    const retry = await Reminder.findOne().lean();
    assert.equal(retry.attempts, 1);
    assert.equal(retry.status, "pending");
    assert.ok(retry.nextAttemptAt > now);
    await runImmunizationReminders({ now });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 0, "backoff prevents immediate retry");
    await runImmunizationReminders({ now: new Date(now.getTime() + 61000) });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 1, "failed delivery retries after backoff");

    await Dose.collection.insertOne({ babyId, doseKey: "a1", state: "administered", administeredOn: "2026-10-23", revision: 1 });
    await Dose.collection.insertOne({ babyId, doseKey: "a2", state: "void", revision: 1 });
    await runImmunizationReminders({ now });
    notice = await Notification.findOne({ type: "immunization_reminder" }).lean();
    protectedRows = await presentProtectedNotifications([notice], recipient);
    assert.ok(!protectedRows[0].immunizationDetail, "completion and void cancel outdated reminder detail");
    await Reminder.deleteMany({}); await Notification.deleteMany({ type: "immunization_reminder" }); await Dose.deleteMany({});
    await Schedule.updateOne({ version: "test-v1" }, { $set: { activationStatus: "pending_verification" } });
    await runImmunizationReminders({ now });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 0, "unverified schedule never activates reminders");
    await Schedule.updateOne({ version: "test-v1" }, { $set: { activationStatus: "active" } });
    await User.updateOne({ _id: recipient }, { $set: { immunizationRemindersEnabled: false } });
    await runImmunizationReminders({ now });
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }), 0, "opt out prevents delivery");
    await User.updateOne({_id:recipient},{$set:{immunizationRemindersEnabled:true}});
    await runImmunizationReminders({now});
    const twinId = new mongoose.Types.ObjectId();
    await Baby.collection.insertOne({_id:twinId,name:"Test Twin",dateOfBirth:"2026-10-23",motherMasterResidentId:"MOTHER-1",scheduleVersion:"test-v1",revision:0,createdBy:recipient,requestKey:"test-birth-b"});
    await runImmunizationReminders({now});
    // The twin's visit was just booked (one message that day); date it back to check its reminder.
    await require("../../models/Appointment").updateMany({ immunizationBabyId: twinId }, { $set: { assignedAt: bookedAt } });
    await runImmunizationReminders({now});
    assert.equal(await Notification.countDocuments({ type: "immunization_reminder" }),2,"twins receive independent baby-specific grouped reminders");
    await Dose.collection.insertOne({babyId,doseKey:"a1",state:"deferred",followUpOn:"2026-10-30",revision:1});
    await runImmunizationReminders({now});
    // One upcoming visit per baby: a dose deferred past it leaves the visit and waits its turn.
    const visit = await require("../../models/Appointment").findOne({immunizationBabyId:babyId,status:"confirmed"}).lean();
    assert.deepEqual(visit.immunizationDoseKeys,["a2"],"the deferred dose leaves the booked visit");
    const visitNotice = await Notification.findOne({immunizationBabyId:babyId,type:"immunization_reminder"}).lean();
    assert.deepEqual(visitNotice.immunizationDetail.vaccines.map(v=>v.key),["a2"],"the reminder lists what the visit now holds");
    assert.ok((await Reminder.findOne({dedupeKey:visitNotice.dedupeKey})).deliveredAt);
    console.log("Immunization reminder worker passed");
  } finally { await mongoose.disconnect(); await repl.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
