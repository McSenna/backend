"use strict";
// The midwife's immunization record editor (kape, 2026-11-26): load a record by baby id, then save
// baby details, dose changes and one edit-log entry in one transaction, or nothing at all.
// Every person, baby and batch here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const h = require("./helpers/medicalRecordHarness");
const User = require("../../models/User");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const MedicalRecord = require("../../models/MedicalRecord");
const RecordEdit = require("../../models/ImmunizationRecordEdit");
const InventoryItem = require("../../models/InventoryItem");
const InventoryBatch = require("../../models/InventoryBatch");
const visitConfig = require("../../config/immunizationVisit");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const call = (path, user, body) =>
  h.request(`/immunization${path}`, { method: "POST", headers: user.role === "resident" ? h.asResident(user) : h.as(user), body });
const longDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

(async () => {
  let failed = false;
  try {
    await h.setupWithFixtures();
    await require("../../services/immunization/initialize").initializeImmunization();
    await Schedule.updateOne({}, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const schedule = await Schedule.findOne({}).lean();
    const midwife = await h.createStaff("midwife");
    const mother = await h.createStaff("resident");
    await User.updateOne({ _id: mother._id }, { $set: { masterResidentId: "TEST-F", verificationMethod: "admin_review" } });
    const today = todayManila();

    const penta = await InventoryItem.create({ name: "Pentavalent (test)", category: "vaccine", unit: "doses", reorderLevel: 0 });
    await InventoryBatch.create({ item: penta._id, batchNumber: "PEN-T1", quantityReceived: 10, quantityRemaining: 10, expiryDate: new Date(`${addDays(today, 90)}T00:00:00Z`) });
    Object.assign(visitConfig.STOCK_ITEM_CODES, { penta: [penta.itemCode] });

    // Ana: 129 days old, birth doses and dose 1 of Penta, OPV and PCV given at 44 days (5 of 15).
    const born = addDays(today, -129);
    const sixWeeks = addDays(born, 44);
    const ana = await Baby.create({ motherMasterResidentId: "TEST-F", name: "Fictional Ana", sex: "female", dateOfBirth: born, scheduleVersion: schedule.version, createdBy: midwife._id, requestKey: "edit-ana" });
    for (const [doseKey, on] of [["bcg-1", born], ["hepb-1", born], ["penta-1", sixWeeks], ["opv-1", sixWeeks], ["pcv-1", sixWeeks]])
      await Dose.create({ babyId: ana._id, doseKey, scheduleVersion: schedule.version, state: "administered", workflowStatus: "completed", administeredOn: on, site: doseKey === "opv-1" ? "By mouth" : "Right thigh", lotNumber: "OLD-1", recordedBy: midwife._id, history: [{ action: "administered", actor: midwife._id, at: new Date() }] });
    const babyId = String(ana._id);
    const view = async () => (await call("/records/view", midwife, { babyId })).body;
    const edit = (body, actor = midwife) => call("/records/edit", actor, { babyId, ...body });
    const penta2 = { doseKey: "penta-2", date: addDays(born, 73), where: "elsewhere", facility: "Legazpi City Health Office", proof: "baby_book" };

    // 1. Only a midwife may load or save the record.
    for (const role of ["doctor", "admin", "bhw", "resident"]) {
      const actor = role === "resident" ? mother : await h.createStaff(role);
      assert.equal((await call("/records/view", actor, { babyId })).status, 403, `${role} view`);
      assert.equal((await edit({ version: "x", reason: "other", doses: [penta2] }, actor)).status, 403, `${role} edit`);
    }

    // 2. The view: by baby id, given doses with details, batch numbers, no edits yet.
    const first = await view();
    assert.equal(first.baby._id, babyId);
    assert.equal(first.mother.masterResidentId, "TEST-F");
    assert.deepEqual(first.doses.map((dose) => dose.doseKey).sort(), ["bcg-1", "hepb-1", "opv-1", "pcv-1", "penta-1"]);
    assert.deepEqual(first.batches.penta, ["PEN-T1"]);
    assert.deepEqual(first.edits, []);
    assert.equal(first.settings.overdueAfterDays, schedule.dueWindowDays);
    assert.equal(typeof first.version, "string");

    // 3. Every rule is checked again on the server, and a refused save changes nothing.
    const refused = async (body, field, message) => {
      const response = await edit({ version: first.version, reason: "correcting_mistake", ...body });
      assert.equal(response.status, 400, `${field}: ${JSON.stringify(response.body)}`);
      assert.equal(response.body.field, field);
      if (message) assert.equal(response.body.message, message);
    };
    await refused({ reason: undefined, doses: [penta2] }, "reason", "Choose why you are changing this record.");
    await refused({ doses: [{ ...penta2, date: "" }] }, "penta-2.date", "Enter the date it was given.");
    await refused({ doses: [{ ...penta2, date: addDays(born, -1) }] }, "penta-2.date", "This is before the baby was born.");
    await refused({ doses: [{ ...penta2, date: addDays(today, 1) }] }, "penta-2.date", "This date is in the future.");
    await refused({ doses: [{ ...penta2, doseKey: "penta-3" }] }, "penta-3.order", "Add Penta 2 first. Doses of the same vaccine are recorded in order.");
    const latePenta1 = { doseKey: "penta-1", date: addDays(born, 75), where: "here", lot: "OLD-1", site: "Right thigh" };
    await refused({ doses: [latePenta1, penta2] }, "penta-2.date", `Must be after Penta 1 (${longDay(addDays(born, 75))}).`);
    await refused({ doses: [{ ...penta2, facility: "" }] }, "penta-2.facility", "Enter where it was given.");
    await refused({ doses: [{ ...penta2, proof: "" }] }, "penta-2.proof", "Choose what you checked.");
    await refused({ doses: [{ doseKey: "penta-2", date: addDays(born, 73), where: "here", lot: "PEN-T1" }] }, "penta-2.site", "Choose the site.");
    await refused({ doses: [{ doseKey: "penta-2", date: addDays(born, 73), where: "here", site: "Left thigh" }] }, "penta-2.lot", "Choose the batch.");
    await refused({ baby: { name: "  " } }, "name", "Enter the baby's name.");
    await refused({ baby: { dateOfBirth: addDays(born, 2) } }, "dateOfBirth", "A dose is dated before this birth date.");
    assert.equal((await edit({ version: first.version, reason: "other", doses: [] })).status, 400, "nothing changed");
    assert.equal(await RecordEdit.countDocuments(), 0);

    // 4. Add Penta 2 given elsewhere with the baby book: 6 of 15, one log entry, stock unchanged.
    const saved = await edit({ version: first.version, reason: "other_facility", note: "Mother showed the baby book", doses: [penta2] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const record = saved.body.record;
    assert.equal(record.doses.length, 6);
    const added = record.doses.find((dose) => dose.doseKey === "penta-2");
    assert.equal(added.historical, true);
    assert.equal(added.historicalProof, "baby_book");
    assert.equal(added.facility, "Legazpi City Health Office");
    assert.equal(record.edits.length, 1);
    assert.deepEqual(record.edits[0].changes, [`Added Penta 2, given ${longDay(addDays(born, 73))} at Legazpi City Health Office`]);
    assert.equal(record.edits[0].reason, "other_facility");
    assert.equal(record.edits[0].note, "Mother showed the baby book");
    const log = await RecordEdit.findOne({}).lean();
    assert.equal(String(log.by), String(midwife._id));
    assert.deepEqual(log.diff.before.doses, { "penta-2": null });
    assert.equal(log.diff.after.doses["penta-2"].proof, "baby_book");
    assert.equal((await MedicalRecord.findOne({ immunizationBabyId: ana._id }).lean()).immunizationProgress.administered, 6);
    assert.equal((await InventoryBatch.findOne({ batchNumber: "PEN-T1" }).lean()).quantityRemaining, 10, "editing never takes stock");

    // 5. A save made from an older copy is refused with 409 and changes nothing.
    const stale = await edit({ version: first.version, reason: "correcting_mistake", baby: { name: "Fictional Ana Two" } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, "RECORD_CHANGED");
    assert.equal((await Baby.findById(ana._id).lean()).name, "Fictional Ana");

    // 6. Removing a dose with a later dose is refused; removing the last one keeps the row as void.
    await refused({ version: record.version, doses: [{ doseKey: "penta-1", remove: true }] }, "penta-1.remove", "Remove Penta 2 first. Later doses depend on this one.");
    const removed = await edit({ version: record.version, reason: "correcting_mistake", doses: [{ doseKey: "penta-2", remove: true }] });
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    const voided = await Dose.findOne({ babyId: ana._id, doseKey: "penta-2" }).lean();
    assert.equal(voided.state, "void", "a removed dose stays in the database");
    assert.equal(voided.history.at(-1).action, "void");
    assert.equal(String(voided.history.at(-1).actor), String(midwife._id));
    assert.deepEqual(removed.body.record.edits[0].changes, [`Removed Penta 2 (was ${longDay(addDays(born, 73))})`]);

    // 7. Baby details: name, sex and a corrected birth date in one save; the birth date can move only
    // while no dose would fall before it.
    const details = await edit({ version: removed.body.record.version, reason: "baby_details", baby: { name: "Fictional Ana B.", sex: "female", dateOfBirth: addDays(born, -2) } });
    assert.equal(details.status, 200, JSON.stringify(details.body));
    assert.deepEqual(details.body.record.edits[0].changes, ["Name: Fictional Ana → Fictional Ana B.", `Date of birth: ${longDay(born)} → ${longDay(addDays(born, -2))}`]);
    const renamed = await Baby.findById(ana._id).lean();
    assert.equal(renamed.dateOfBirth, addDays(born, -2));
    assert.equal(renamed.nameHistory.at(-1).name, "Fictional Ana");

    // 8. A failure part-way through undoes every write of the save.
    const create = RecordEdit.create.bind(RecordEdit);
    RecordEdit.create = async () => { throw new Error("Simulated log failure"); };
    try {
      const broken = await edit({ version: details.body.record.version, reason: "other_facility", baby: { name: "Should not stay" }, doses: [penta2] });
      assert.equal(broken.status, 500);
    } finally {
      RecordEdit.create = create;
    }
    assert.equal((await Baby.findById(ana._id).lean()).name, "Fictional Ana B.");
    assert.equal((await Dose.findOne({ babyId: ana._id, doseKey: "penta-2" }).lean()).state, "void");
    assert.equal(await RecordEdit.countDocuments(), 3);

    // 9. A dose given here takes the batch and site from the lists; the server fills the clinician.
    const here = await edit({ version: details.body.record.version, reason: "correcting_mistake", doses: [{ doseKey: "penta-2", date: addDays(born, 73), time: "09:35", where: "here", lot: "PEN-T1", site: "Left thigh", reaction: "Mild fever that evening" }] });
    assert.equal(here.status, 200, JSON.stringify(here.body));
    const hereDose = here.body.record.doses.find((dose) => dose.doseKey === "penta-2");
    assert.equal(hereDose.historical, false);
    assert.equal(hereDose.historicalProof, null);
    assert.equal(hereDose.lotNumber, "PEN-T1");
    assert.equal(hereDose.immediateReaction, "Mild fever that evening");
    assert.ok(hereDose.administeredBy, "the signed-in midwife");
    assert.equal((await InventoryBatch.findOne({ batchNumber: "PEN-T1" }).lean()).quantityRemaining, 10);
    // 10. A dose saved here before batches and sites were recorded can be corrected without inventing either.
    await Dose.updateOne({ babyId: ana._id, doseKey: "bcg-1" }, { $unset: { lotNumber: "" } });
    await Dose.updateOne({ babyId: ana._id, doseKey: "hepb-1" }, { $unset: { lotNumber: "", site: "" } });
    const current = (await view()).version;
    const noLot = await edit({ version: current, reason: "correcting_mistake", doses: [
      { doseKey: "bcg-1", date: addDays(born, -2), time: "08:15", where: "here", site: "Right upper arm" },
      { doseKey: "hepb-1", date: addDays(born, -2), time: "08:20", where: "here" },
    ] });
    assert.equal(noLot.status, 200, JSON.stringify(noLot.body));
    assert.equal((await Dose.findOne({ babyId: ana._id, doseKey: "bcg-1" }).lean()).administeredAt, "08:15");
    console.log("immunizationRecordEdit: all checks passed");
  } catch (error) {
    failed = true;
    console.error(error);
  }
  await h.finish(failed);
})();
