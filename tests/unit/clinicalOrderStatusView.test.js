"use strict";

const assert = require("node:assert/strict");
const rules = require("../../services/clinicalOrder/statusRules");
const { forResident, forStaffViewer } = require("../../services/clinicalOrder/orderView");
const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");
const { VALID_ACTIONS } = require("../../models/systemLog/logVocabulary");
const { getModuleForAction } = require("../../services/systemLog/logClassification");

const conflict = (error) => error.statusCode === 409;

// Prescriptions: draft -> issued -> discontinued | completed, never back.
assert.equal(rules.canMovePrescription("draft", "issued"), true);
assert.equal(rules.canMovePrescription("issued", "discontinued"), true);
assert.equal(rules.canMovePrescription("issued", "completed"), true);
assert.equal(rules.canMovePrescription("draft", "completed"), false, "a draft is issued before it ends");
assert.equal(rules.canMovePrescription("completed", "issued"), false);
assert.throws(() => rules.assertPrescriptionMove("discontinued", "completed"), conflict);
assert.throws(() => rules.assertDraft("issued"), conflict, "issued prescriptions are fixed");

// Lab requests may skip ahead, never go back; only a result can be reviewed.
assert.equal(rules.canMoveLabRequest("ordered", "processing"), true);
assert.equal(rules.canMoveLabRequest("ordered", "reviewed"), false);
assert.equal(rules.canMoveLabRequest("processing", "sample_collected"), false);
assert.equal(rules.canMoveLabRequest("result_available", "reviewed"), true);
assert.equal(rules.canMoveLabRequest("reviewed", "cancelled"), false, "a reviewed result is final");
assert.equal(rules.canRecordLabResult("result_available"), true, "results are corrected until reviewed");
assert.throws(() => rules.assertResultEditable("reviewed"), conflict);
assert.throws(() => rules.assertLabMove("cancelled", "processing"), conflict);

// Resident view: no drafts, notes, staff ids or unreviewed values.
const staffDoc = { _id: "TEST-staff", fullname: "TEST Doctor", role: "doctor" };
const prescriptions = [
  { _id: "p1", medicalRecord: "r1", serviceType: "consultation", status: "draft", prescriber: staffDoc, items: [], notes: "TEST secret", requestKey: "k" },
  { _id: "p2", medicalRecord: "r1", serviceType: "consultation", status: "discontinued", prescriber: staffDoc, discontinueReason: "TEST reason", notes: "TEST secret", statusHistory: [{ by: "TEST-staff" }], items: [{ genericName: "Amoxicillin", dose: "1 capsule", route: "oral", frequency: "Every 8 hours" }] },
];
const labRequests = [
  { _id: "l1", medicalRecord: "r1", status: "result_available", testName: "Urinalysis", requestedBy: staffDoc, result: { summary: "TEST unreviewed", values: [] }, reviewNote: "TEST note" },
  { _id: "l2", medicalRecord: "r1", status: "reviewed", testName: "Complete blood count", requestedBy: staffDoc, reviewedAt: new Date(), reviewNote: "TEST note", result: { summary: "Within range", values: [{ name: "Hemoglobin", value: "130", unit: "g/L" }], resultDate: new Date(), recordedBy: "TEST-staff" } },
];
const residentView = forResident({ prescriptions, labRequests });
const residentText = JSON.stringify(residentView);
assert.deepEqual(residentView.prescriptions.map((p) => p._id), ["p2"], "drafts never reach residents");
for (const hidden of ["TEST secret", "TEST reason", "TEST note", "TEST unreviewed", "TEST-staff", "requestKey", "statusHistory"]) {
  assert.equal(residentText.includes(hidden), false, `resident view leaks ${hidden}`);
}
assert.equal(residentView.prescriptions[0].prescriberName, "TEST Doctor");
assert.equal(residentView.labRequests[0].result, null, "values wait for review");
assert.equal(residentView.labRequests[1].result.values[0].value, "130");

// Staff view: drafts only for their author; retry keys never.
assert.equal(forStaffViewer({ prescriptions }, "TEST-other").prescriptions.length, 1);
const authorView = forStaffViewer({ prescriptions }, "TEST-staff");
assert.equal(authorView.prescriptions.length, 2);
assert.equal("requestKey" in authorView.prescriptions[0], false);

// Models: bounds hold without a database.
const ids = { medicalRecord: "64b000000000000000000001", prescriber: "64b000000000000000000002" };
const validationOf = (doc) => doc.validate().then(() => null, (error) => error.errors);
const checkModels = async () => {
  assert.ok((await validationOf(new Prescription({ ...ids, serviceType: "consultation", prescriberRole: "doctor", items: [] }))).items, "at least one medicine");
  assert.equal(await validationOf(new Prescription({ ...ids, serviceType: "consultation", prescriberRole: "doctor", items: [{ genericName: "Paracetamol", dose: "1 tablet", route: "oral", frequency: "Every 6 hours" }] })), null);
  assert.ok((await validationOf(new LabRequest({ medicalRecord: ids.medicalRecord, serviceType: "prenatal", requestedBy: ids.prescriber, requestedByRole: "midwife", status: "lost" }))).status);
};

// Audit actions exist and file under patient records.
for (const action of ["PRESCRIPTION_ISSUED", "PRESCRIPTION_DRAFT_DISCARDED", "LAB_REQUEST_CREATED", "LAB_RESULT_REVIEWED", "LAB_REQUEST_CANCELLED"]) {
  assert.ok(VALID_ACTIONS.includes(action), action);
  assert.equal(getModuleForAction(action), "Patients", action);
}

checkModels()
  .then(() => console.log("Clinical order statuses, resident and staff views, models and audit actions passed"))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
