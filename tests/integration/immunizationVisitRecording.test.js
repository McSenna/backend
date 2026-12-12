"use strict";
// The midwife's "Complete immunization visit" screen (kape, 2026-11-26): load one visit by its
// linked baby id, then record doses, take stock and complete the visit in one transaction.
// Every person, baby and batch here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const h = require("./helpers/medicalRecordHarness");
const User = require("../../models/User");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const InventoryItem = require("../../models/InventoryItem");
const InventoryBatch = require("../../models/InventoryBatch");
const InventoryTransaction = require("../../models/InventoryTransaction");
const visitConfig = require("../../config/immunizationVisit");
const completionWindow = require("../../services/immunization/completionWindow");
const appointmentSync = require("../../services/immunization/appointmentSync");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const call = (path, user, body) =>
  h.request(`/immunization${path}`, { method: "POST", headers: user.role === "resident" ? h.asResident(user) : h.as(user), body });
const utcDay = (day) => new Date(`${day}T00:00:00.000Z`);

(async () => {
  let failed = false;
  const readClock = completionWindow.clock.now;
  try {
    await h.setupWithFixtures();
    await require("../../services/immunization/initialize").initializeImmunization();
    await Schedule.updateOne({}, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const schedule = await Schedule.findOne({}).lean();
    const midwife = await h.createStaff("midwife");
    const mother = await h.createStaff("resident");
    await User.updateOne({ _id: mother._id }, { $set: { masterResidentId: "TEST-F", verificationMethod: "admin_review" } });
    const today = todayManila();
    completionWindow.clock.now = () => new Date("2026-11-26T08:30:00+08:00");

    // Stock: two Penta batches (one expiring soon), OPV, PCV with an expired batch too, no IPV.
    const item = async (name, batches) => {
      const created = await InventoryItem.create({ name, category: "vaccine", unit: "doses", reorderLevel: 0 });
      for (const [batchNumber, expiresIn, quantity] of batches)
        await InventoryBatch.create({ item: created._id, batchNumber, quantityReceived: quantity, quantityRemaining: quantity, expiryDate: utcDay(addDays(today, expiresIn)) });
      return created;
    };
    const penta = await item("Pentavalent (test)", [["PEN-A", 4, 4], ["PEN-B", 94, 24]]);
    const opv = await item("bOPV (test)", [["OPV-C", 66, 40]]);
    const pcv = await item("PCV (test)", [["PCV-OLD", -1, 9], ["PCV-D", 155, 12]]);
    Object.assign(visitConfig.STOCK_ITEM_CODES, { penta: [penta.itemCode], opv: [opv.itemCode], pcv: [pcv.itemCode] });
    const batchOf = async (batchNumber) => InventoryBatch.findOne({ batchNumber }).lean();

    let babySeq = 0;
    const newBaby = async (ageDays, given = {}) => {
      babySeq += 1;
      const born = addDays(today, -ageDays);
      const baby = await Baby.create({ motherMasterResidentId: "TEST-F", name: `Fictional baby ${babySeq}`, dateOfBirth: born, scheduleVersion: schedule.version, createdBy: midwife._id, requestKey: `visit-${babySeq}` });
      for (const [doseKey, daysAgo] of Object.entries({ "bcg-1": ageDays, "hepb-1": ageDays, ...given }))
        await Dose.create({ babyId: baby._id, doseKey, scheduleVersion: schedule.version, state: "administered", workflowStatus: "completed", administeredOn: addDays(today, -daysAgo), recordedBy: midwife._id });
      return baby;
    };
    const newVisit = (baby) =>
      Appointment.create({ resident: mother._id, consultationType: "immunization", immunizationBabyId: baby?._id ?? null, status: "processing", slotStart: new Date(`${today}T08:10:00+08:00`), ageTier: 0, prioritySortKey: 0 });
    const ids = async (...names) => Promise.all(names.map(async (name) => String((await batchOf(name))._id)));

    // 1. Only a midwife may load or save the visit screen.
    const liam = await newBaby(47);
    const visit = await newVisit(liam);
    for (const role of ["doctor", "admin", "bhw", "resident"]) {
      const actor = await h.createStaff(role);
      assert.equal((await call("/visits/context", actor, { appointmentId: String(visit._id) })).status, 403, `${role} context`);
      assert.equal((await call("/visits/record", actor, { appointmentId: String(visit._id), babyId: String(liam._id) })).status, 403, `${role} record`);
    }

    // 2. A visit with no linked baby id is reported as unlinked, with no baby data.
    const unlinked = await call("/visits/context", midwife, { appointmentId: String((await newVisit(null))._id) });
    assert.deepEqual(Object.keys(unlinked.body).sort(), ["linked", "visit"]);
    assert.equal(unlinked.body.linked, false);

    // 3. The context: baby by linked id, given doses, usable batches first-expiring first, settings.
    const context = (await call("/visits/context", midwife, { appointmentId: String(visit._id) })).body;
    assert.equal(context.linked, true);
    assert.equal(context.baby._id, String(liam._id));
    assert.equal(context.mother.masterResidentId, "TEST-F");
    assert.deepEqual(context.given.map((row) => row.doseKey).sort(), ["bcg-1", "hepb-1"]);
    assert.deepEqual(context.stock.penta.map((row) => row.batchNumber), ["PEN-A", "PEN-B"]);
    assert.deepEqual(context.stock.pcv.map((row) => row.batchNumber), ["PCV-D"], "an expired batch is never offered");
    assert.deepEqual(context.stock.ipv, []);
    assert.equal(context.settings.completionOpen, true);
    assert.deepEqual(context.settings.immunizationDays, [4]);

    // 4. A missing site is refused before anything is written.
    const [penA, opvC, pcvD, pcvOld] = await ids("PEN-A", "OPV-C", "PCV-D", "PCV-OLD");
    const record = (baby, appointment, doses, extra = {}) =>
      call("/visits/record", midwife, { appointmentId: String(appointment._id), babyId: String(baby._id), doses, ...extra });
    assert.equal((await record(liam, visit, [{ doseKey: "penta-1", batchId: penA, site: "" }])).status, 400);
    assert.equal((await record(liam, visit, [{ doseKey: "penta-1", batchId: penA, site: "Left arm" }])).status, 400, "a site outside the vaccine's options");

    // 5. All or nothing: one good dose and one expired batch leaves no record and no stock change.
    const mixed = await record(liam, visit, [{ doseKey: "penta-1", batchId: penA, site: "Left thigh" }, { doseKey: "pcv-1", batchId: pcvOld, site: "Right thigh" }]);
    assert.equal(mixed.status, 409, JSON.stringify(mixed.body));
    assert.equal(await Dose.countDocuments({ babyId: liam._id, doseKey: "penta-1" }), 0);
    assert.equal((await batchOf("PEN-A")).quantityRemaining, 4);

    // 6. A failure at the last step (the next booking) undoes doses, stock and completion.
    const realSync = appointmentSync.syncImmunizationAppointment;
    appointmentSync.syncImmunizationAppointment = async () => { throw new Error("Simulated booking failure"); };
    const broken = await record(liam, visit, [{ doseKey: "penta-1", batchId: penA, site: "Left thigh" }]);
    appointmentSync.syncImmunizationAppointment = realSync;
    assert.equal(broken.status, 500);
    assert.equal(await Dose.countDocuments({ babyId: liam._id, doseKey: "penta-1" }), 0);
    assert.equal((await batchOf("PEN-A")).quantityRemaining, 4);
    assert.equal(await InventoryTransaction.countDocuments({ type: "STOCK_OUT" }), 0);
    assert.equal((await Appointment.findById(visit._id).lean()).status, "processing");
    assert.equal(await MedicalRecord.countDocuments({ appointment: visit._id }), 0);

    // The midwife line calls in by itself: with the room free after step 7, the next
    // checked-in visit is called. The unlinked visit from step 2 is closed so only Liam's is in the room.
    await Appointment.updateMany({ _id: { $ne: visit._id }, status: "processing" }, { $set: { status: "completed", completedAt: new Date() } });
    const waiting = await Appointment.create({ resident: mother._id, consultationType: "immunization", status: "confirmed", slotStart: new Date(`${today}T09:00:00+08:00`), checkedInAt: new Date(), ageTier: 0, prioritySortKey: 0 });

    // 7. Happy path: three doses, three batches down by one, visit completed, next visit booked.
    const done = await record(liam, visit, [
      { doseKey: "penta-1", batchId: penA, site: "Left thigh" },
      { doseKey: "opv-1", batchId: opvC, site: "By mouth" },
      { doseKey: "pcv-1", batchId: pcvD, site: "Right thigh" },
    ], { weightKg: 4.6, temperatureC: 36.7, notes: "Watch for fever tonight." });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.deepEqual(done.body.recordedDoseKeys, ["penta-1", "opv-1", "pcv-1"]);
    assert.equal((await Appointment.findById(waiting._id).lean()).status, "processing", "the next checked-in visit is called in");
    const penta1 = await Dose.findOne({ babyId: liam._id, doseKey: "penta-1" }).lean();
    assert.equal(penta1.state, "administered");
    assert.equal(penta1.administeredOn, today);
    assert.equal(penta1.lotNumber, "PEN-A");
    assert.equal(penta1.site, "Left thigh");
    assert.equal(penta1.route, "Intramuscular");
    assert.equal(penta1.administeredBy, midwife.fullname);
    assert.deepEqual(await Promise.all(["PEN-A", "OPV-C", "PCV-D"].map(async (name) => (await batchOf(name)).quantityRemaining)), [3, 39, 11]);
    const completed = await Appointment.findById(visit._id).lean();
    assert.equal(completed.status, "completed");
    const visitRecord = await MedicalRecord.findById(completed.medicalRecord).lean();
    assert.equal(String(visitRecord._id), done.body.medicalRecordId);
    assert.equal(visitRecord.serviceDetails.visitScreen.weightKg, 4.6);
    assert.equal(visitRecord.notes, "Watch for fever tonight.");
    assert.equal(visitRecord.itemsGiven.length, 3);
    const movements = await InventoryTransaction.find({ type: "STOCK_OUT" }).lean();
    assert.equal(movements.length, 3);
    assert.ok(movements.every((row) => String(row.relatedMedicalRecord) === done.body.medicalRecordId && String(row.relatedAppointment) === String(visit._id)));
    assert.ok(done.body.nextAppointment, "the next visit is booked in the same save");
    assert.ok((await Appointment.exists({ immunizationBabyId: liam._id, source: "auto_immunization", status: "confirmed" })), "next visit exists");

    // 8. The same visit cannot be saved twice.
    const again = await record(liam, visit, []);
    assert.equal(again.status, 409);
    assert.equal(again.body.code, "VISIT_ALREADY_COMPLETED");

    // 9. Dose 2 within 28 days of dose 1, and a dose before its previous one, are refused.
    const ana = await newBaby(119, { "penta-1": 20 });
    const anaVisit = await newVisit(ana);
    const early = await record(ana, anaVisit, [{ doseKey: "penta-2", batchId: penA, site: "Left thigh" }]);
    assert.equal(early.body.code, "DOSE_INTERVAL_NOT_REACHED", JSON.stringify(early.body));
    const outOfOrder = await record(ana, anaVisit, [{ doseKey: "opv-2", batchId: opvC, site: "By mouth" }]);
    assert.equal(outOfOrder.body.code, "DOSE_ORDER_NOT_REACHED");

    // 10. The visit must still be linked to the baby the screen showed.
    const wrongBaby = await record(liam, anaVisit, []);
    assert.equal(wrongBaby.status, 409);

    // 11. Completing without vaccines keeps the skip reasons on the visit record.
    const none = await record(ana, anaVisit, [], { skipped: [{ doseKey: "opv-1", reason: "unwell" }] });
    assert.equal(none.status, 200, JSON.stringify(none.body));
    const noneRecord = await MedicalRecord.findById(none.body.medicalRecordId).lean();
    assert.deepEqual(noneRecord.serviceDetails.visitScreen.skippedDoses, [{ doseKey: "opv-1", reason: "unwell" }]);
    assert.equal(await Dose.countDocuments({ babyId: ana._id, administeredOn: today }), 0);

    console.log("Immunization visit recording passed");
  } catch (error) {
    failed = true;
    console.error(error);
  } finally {
    completionWindow.clock.now = readClock;
  }
  await h.finish(failed);
})();
