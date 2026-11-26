"use strict";
// Visit rules from 2026-11-26 (kape): a midwife completes an immunization visit only on Thursday
// from 8:00 AM to 12:00 noon (Manila), the automatic close waits for that window, only a midwife
// records a dose ("meet vaccine"), and a dose the baby is not old enough for cannot be entered or
// edited. Every person and baby here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const h = require("./helpers/medicalRecordHarness");
const User = require("../../models/User");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const completionWindow = require("../../services/immunization/completionWindow");
const { runImmunizationAppointmentSync } = require("../../services/immunization/automaticAppointments");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const call = (path, user, body) =>
  h.request(`/immunization${path}`, { method: "POST", headers: user.role === "resident" ? h.asResident(user) : h.as(user), body });
const manila = (local) => new Date(`${local}:00+08:00`);

(async () => {
  let failed = false;
  try {
    await h.setupWithFixtures();
    await require("../../services/immunization/initialize").initializeImmunization();
    await Schedule.updateOne({}, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const midwife = await h.createStaff("midwife");
    const mother = await h.createStaff("resident");
    await User.updateOne({ _id: mother._id }, { $set: { masterResidentId: "TEST-F", verificationMethod: "admin_review" } });
    const today = todayManila();

    // About 8.5 weeks old: the birth and 6-week doses are due, the 10-week ones are not.
    const born = addDays(today, -60);
    const baby = (await call("/babies", midwife, { motherMasterResidentId: "TEST-F", dateOfBirth: born, requestKey: "rules-1", name: "Fictional baby" })).body.baby;
    const ctx = { motherMasterResidentId: "TEST-F", babyId: baby._id };

    // 1. Recording a dose ("meet vaccine"), changing it, planning it and completing the visit are midwife-only.
    for (const role of ["doctor", "admin", "bhw", "resident"]) {
      const actor = await h.createStaff(role);
      for (const [path, body] of [
        ["/administrations", { ...ctx, doseKey: "bcg-1", administeredOn: born }],
        ["/corrections", { ...ctx, doseKey: "bcg-1", action: "void", reason: "Test", expectedRevision: 0 }],
        ["/follow-up", { ...ctx, doseKey: "bcg-1", followUpOn: today, deferred: true, reason: "Test" }],
        ["/drafts", { ...ctx, doseKey: "bcg-1", expectedRevision: null }],
        ["/visits/complete", { ...ctx, appointmentId: String(new mongoose.Types.ObjectId()) }],
      ]) assert.equal((await call(path, actor, body)).status, 403, `${role} ${path}`);
    }

    // 2. Age: a dose the baby is not old enough for is refused on every write, with its own code.
    for (const [path, body] of [
      ["/administrations", { ...ctx, doseKey: "penta-2", administeredOn: today }],
      ["/drafts", { ...ctx, doseKey: "penta-2", expectedRevision: null, remarks: "Early" }],
      ["/follow-up", { ...ctx, doseKey: "penta-2", followUpOn: addDays(today, 14), deferred: true, reason: "Early" }],
    ]) {
      const refused = await call(path, midwife, body);
      assert.equal(refused.status, 409, `${path} ${JSON.stringify(refused.body)}`);
      assert.equal(refused.body.code, "DOSE_AGE_NOT_REACHED");
      assert.match(refused.body.message, /10 weeks/);
    }
    assert.equal(await Dose.countDocuments({ babyId: baby._id, doseKey: "penta-2" }), 0, "nothing was written for the early dose");

    // An eligible dose cannot be dated before the age it needs, as a new record or a correction.
    const early = await call("/administrations", midwife, { ...ctx, doseKey: "penta-1", administeredOn: addDays(born, 30) });
    assert.equal(early.status, 409);
    assert.equal(early.body.code, "DOSE_AGE_NOT_REACHED");
    assert.equal((await call("/administrations", midwife, { ...ctx, doseKey: "penta-1", administeredOn: addDays(born, 45) })).status, 201);
    const penta = await Dose.findOne({ babyId: baby._id, doseKey: "penta-1" }).lean();
    const backdated = await call("/corrections", midwife, { ...ctx, doseKey: "penta-1", action: "correct", reason: "Date check", expectedRevision: penta.revision, administration: { administeredOn: addDays(born, 20) } });
    assert.equal(backdated.status, 409);
    assert.equal(backdated.body.code, "DOSE_AGE_NOT_REACHED");

    // The checklist says which doses the baby is old enough for.
    const checklist = (await call("/checklist", midwife, ctx)).body;
    const eligible = Object.fromEntries(checklist.doses.map((dose) => [dose.key, dose.eligible]));
    assert.equal(eligible["bcg-1"], true);
    assert.equal(eligible["penta-1"], true);
    assert.equal(eligible["penta-2"], false);
    assert.equal(eligible["mmr-1"], false);

    // 3. The midwife's completion opens only during the Thursday session (Manila).
    assert.equal((await call("/administrations", midwife, { ...ctx, doseKey: "bcg-1", administeredOn: today })).status, 201);
    const visit = await Appointment.create({ resident: mother._id, consultationType: "immunization", immunizationBabyId: baby._id, status: "confirmed", slotStart: new Date(`${today}T00:00:00+08:00`), ageTier: 0, prioritySortKey: 0 });
    const complete = () => call("/visits/complete", midwife, { ...ctx, appointmentId: String(visit._id) });
    const readClock = completionWindow.clock.now;
    try {
      for (const closed of ["2026-11-25T09:00", "2026-11-26T07:59", "2026-11-26T12:00", "2026-11-27T09:00"]) {
        completionWindow.clock.now = () => manila(closed);
        const refused = await complete();
        assert.equal(refused.status, 409, closed);
        assert.equal(refused.body.code, "VISIT_COMPLETION_WINDOW_CLOSED");
      }
      assert.equal((await Appointment.findById(visit._id).lean()).status, "confirmed", "a refused completion changes nothing");
      completionWindow.clock.now = () => manila("2026-11-26T08:00");
      const done = await complete();
      assert.equal(done.status, 200, JSON.stringify(done.body));
      assert.equal(done.body.appointment.status, "completed");
    } finally {
      completionWindow.clock.now = readClock;
    }

    // 4. The automatic close (every dose of the visit recorded) waits for the window.
    const motherA = await h.createStaff("resident");
    await User.updateOne({ _id: motherA._id }, { $set: { masterResidentId: "TEST-A", verificationMethod: "admin_review" } });
    const schedule = await Schedule.findOne({}).lean();
    const auto = await Baby.create({ motherMasterResidentId: "TEST-A", name: "Fictional baby two", dateOfBirth: "2026-09-30", scheduleVersion: schedule.version, createdBy: midwife._id, requestKey: "rules-2" });
    const give = (doseKey, administeredOn) =>
      Dose.create({ babyId: auto._id, doseKey, scheduleVersion: schedule.version, state: "administered", workflowStatus: "completed", administeredOn, recordedBy: midwife._id });
    await give("bcg-1", "2026-10-01");
    await give("hepb-1", "2026-10-01");
    const sync = (local) => runImmunizationAppointmentSync(auto._id, { now: manila(local), actorId: midwife._id });
    assert.equal((await sync("2026-11-25T23:28")).state, "scheduled");
    for (const key of ["penta-1", "opv-1", "pcv-1"]) await give(key, "2026-11-26");
    const held = await sync("2026-11-26T07:30");
    assert.equal(held.state, "awaiting_completion", "doses recorded before 8:00 hold the visit open");
    assert.equal(held.appointment.date, "2026-11-26");
    const visits = () => Appointment.find({ immunizationBabyId: auto._id, source: "auto_immunization" }).sort({ createdAt: 1 }).lean();
    assert.deepEqual((await visits()).map((row) => row.status), ["confirmed"]);
    assert.equal((await Baby.findById(auto._id).lean()).autoBooking.state, "awaiting_completion");
    const closed = await sync("2026-11-26T08:05");
    assert.equal(closed.state, "scheduled", "inside the window the visit closes and the next one is booked");
    assert.deepEqual((await visits()).map((row) => row.status), ["completed", "confirmed"]);

    console.log("Immunization visit rules passed");
  } catch (error) {
    failed = true;
    console.error(error);
  }
  await h.finish(failed);
})();
