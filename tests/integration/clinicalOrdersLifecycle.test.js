"use strict";

// Prescriptions and lab requests made from a record: who may do what, what a
// resident sees, concurrent changes and the staff worklist. Everything is invented.
const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const MedicalRecord = require("../../models/MedicalRecord");
const Notification = require("../../models/Notification");
const Prescription = require("../../models/Prescription");
const SystemLog = require("../../models/SystemLog");

const LINE = { genericName: "Amoxicillin", strength: "500 mg", dose: "1 capsule", route: "oral", frequency: "Every 8 hours", duration: "7 days", quantity: 21, quantityUnit: "capsules" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

const recordFor = (resident, provider, serviceType) =>
  MedicalRecord.create({
    resident: resident._id, appointment: new mongoose.Types.ObjectId(), provider: provider._id,
    providerRole: provider.role, serviceType, assessment: "Test assessment", completedAt: new Date(),
  });

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  const call = (method, path, token, body) => harness.request(path, { method, token, body });

  try {
    const { user: resident, token: residentToken } = await createUser("resident");
    const { token: strangerToken } = await createUser("resident");
    const { user: doctorUser, token: doctor } = await createUser("doctor");
    const { token: doctor2 } = await createUser("doctor");
    const { user: midwifeUser, token: midwife } = await createUser("midwife");
    const { token: bhw } = await createUser("bhw");
    const { token: admin } = await createUser("admin");
    const record = await recordFor(resident, doctorUser, "consultation");
    const prenatalRecord = await recordFor(resident, midwifeUser, "prenatal");
    const ordersOf = (token, target = record) => call("GET", `/medical-records/${target._id}/orders`, token);

    console.log("\nDrafts belong to the doctor who starts them");
    const draft = await call("POST", "/prescriptions", doctor, { medicalRecordId: String(record._id), items: [LINE], notes: "TEST care team note", requestKey: "TEST-key-0001" });
    check("the doctor saves a draft (201)", draft.status === 201 && draft.body.prescription?.status === "draft", JSON.stringify(draft.body).slice(0, 200));
    const retry = await call("POST", "/prescriptions", doctor, { medicalRecordId: String(record._id), items: [LINE], requestKey: "TEST-key-0001" });
    check("a retried submit returns the same draft", retry.status === 200 && retry.body.prescription?._id === draft.body.prescription?._id);
    check("only one prescription exists", (await Prescription.countDocuments({ medicalRecord: record._id })) === 1);
    const id = draft.body.prescription._id;
    check("the author sees the draft", (await ordersOf(doctor)).body.prescriptions?.length === 1);
    check("another doctor does not", (await ordersOf(doctor2)).body.prescriptions?.length === 0);
    check("the resident does not", (await ordersOf(residentToken)).body.prescriptions?.length === 0);
    check("another doctor cannot issue it (403)", (await call("POST", `/prescriptions/${id}/issue`, doctor2)).status === 403);

    console.log("\nRoles that never prescribe are refused");
    for (const [role, token] of [["midwife", midwife], ["bhw", bhw], ["admin", admin], ["resident", residentToken]]) {
      const attempt = await call("POST", "/prescriptions", token, { medicalRecordId: String(record._id), items: [LINE] });
      check(`${role} cannot prescribe (403)`, attempt.status === 403, `status ${attempt.status}`);
    }
    check("the doctor cannot prescribe on a prenatal record (403)", (await call("POST", "/prescriptions", doctor, { medicalRecordId: String(prenatalRecord._id), items: [LINE] })).status === 403);

    console.log("\nIssuing: once, and the resident is told without details");
    const [first, second] = await Promise.all([call("POST", `/prescriptions/${id}/issue`, doctor), call("POST", `/prescriptions/${id}/issue`, doctor)]);
    check("one of two simultaneous issues wins", [first.status, second.status].sort().join() === "200,409", `${first.status},${second.status}`);
    check("an issued prescription cannot be edited (409)", (await call("PATCH", `/prescriptions/${id}`, doctor, { items: [LINE] })).status === 409);
    const residentView = (await ordersOf(residentToken)).body;
    check("the resident now sees it", residentView.prescriptions?.length === 1 && residentView.prescriptions[0].items[0].genericName === "Amoxicillin");
    check("without the care team note or staff ids", !JSON.stringify(residentView).includes("TEST care team note") && !JSON.stringify(residentView).includes(String(doctorUser._id)));
    await settle();
    const notice = await Notification.findOne({ recipient: resident._id, type: "health_record_update" }).lean();
    check("the resident gets one generic notice", Boolean(notice) && !/amoxicillin/i.test(`${notice.title} ${notice.body}`));
    check("a stranger cannot read the orders (403)", (await ordersOf(strangerToken)).status === 403);
    check("the midwife cannot read a consultation's orders (403)", (await ordersOf(midwife)).status === 403);
    check("the admin can read them (200)", (await ordersOf(admin)).status === 200);

    console.log("\nEnding a prescription");
    check("discontinuing needs a reason (422)", (await call("POST", `/prescriptions/${id}/discontinue`, doctor2, {})).status === 422);
    check("any doctor on the service may discontinue (200)", (await call("POST", `/prescriptions/${id}/discontinue`, doctor2, { reason: "TEST reason" })).status === 200);
    check("a discontinued prescription cannot be completed (409)", (await call("POST", `/prescriptions/${id}/complete`, doctor)).status === 409);
    check("the resident sees the status, not the reason", !JSON.stringify((await ordersOf(residentToken)).body).includes("TEST reason"));

    console.log("\nDiscarding a draft");
    const throwaway = await call("POST", "/prescriptions", doctor, { medicalRecordId: String(record._id), items: [LINE] });
    const discard = await call("DELETE", `/prescriptions/${throwaway.body.prescription._id}`, doctor);
    check("the author discards the draft (200)", discard.status === 200);
    check("the draft is gone", !(await Prescription.exists({ _id: throwaway.body.prescription._id })));
    await settle();
    check("the discard is logged", Boolean(await SystemLog.exists({ action: "PRESCRIPTION_DRAFT_DISCARDED" })));

    console.log("\nLab request: BHW records, the clinician reviews");
    const lab = await call("POST", "/lab-requests", midwife, { medicalRecordId: String(prenatalRecord._id), testName: "Complete blood count", performingLab: "TEST Outside Lab" });
    check("the midwife requests a prenatal test (201)", lab.status === 201, JSON.stringify(lab.body).slice(0, 200));
    const labId = lab.body.labRequest._id;
    check("the BHW cannot request tests (403)", (await call("POST", "/lab-requests", bhw, { medicalRecordId: String(prenatalRecord._id), testName: "X" })).status === 403);
    check("the BHW marks the sample collected (200)", (await call("POST", `/lab-requests/${labId}/progress`, bhw, { status: "sample_collected" })).status === 200);
    check("progress never goes back (409)", (await call("POST", `/lab-requests/${labId}/progress`, bhw, { status: "sample_collected" })).status === 409);
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const result = await call("PUT", `/lab-requests/${labId}/result`, bhw, { values: [{ name: "Hemoglobin", value: "125", unit: "g/L", referenceRange: "120-160" }], resultDate: today });
    check("the BHW records the result (200)", result.status === 200 && result.body.labRequest?.status === "result_available", JSON.stringify(result.body).slice(0, 200));
    check("the resident sees no values before review", (await ordersOf(residentToken, prenatalRecord)).body.labRequests?.[0]?.result === null);
    const recordedAt = result.body.labRequest.result.recordedAt;
    check("the BHW cannot review (403)", (await call("POST", `/lab-requests/${labId}/review`, bhw, { resultRecordedAt: recordedAt })).status === 403);
    check("the doctor cannot review a prenatal result (403)", (await call("POST", `/lab-requests/${labId}/review`, doctor, { resultRecordedAt: recordedAt })).status === 403);
    const corrected = await call("PUT", `/lab-requests/${labId}/result`, bhw, { values: [{ name: "Hemoglobin", value: "126", unit: "g/L" }], resultDate: today });
    check("a review of the old result is refused (409)", (await call("POST", `/lab-requests/${labId}/review`, midwife, { resultRecordedAt: recordedAt })).status === 409);
    const review = await call("POST", `/lab-requests/${labId}/review`, midwife, { resultRecordedAt: corrected.body.labRequest.result.recordedAt, reviewNote: "TEST review note" });
    check("the midwife reviews the current result (200)", review.status === 200 && review.body.labRequest?.status === "reviewed");
    const residentLab = (await ordersOf(residentToken, prenatalRecord)).body.labRequests?.[0];
    check("the resident now sees the reviewed values", residentLab?.result?.values?.[0]?.value === "126");
    check("but not the review note", !JSON.stringify(residentLab).includes("TEST review note"));
    check("a reviewed request cannot be cancelled (409)", (await call("POST", `/lab-requests/${labId}/cancel`, midwife, { reason: "TEST" })).status === 409);

    console.log("\nWorklist and deleted records");
    const open = await call("POST", "/lab-requests", doctor, { medicalRecordId: String(record._id), testName: "Urinalysis" });
    const bhwList = await call("POST", "/lab-requests/search", bhw, { view: "in_progress" });
    check("the BHW worklist shows the open request with a patient name", bhwList.body.rows?.some((row) => row._id === open.body.labRequest._id && row.patientName === resident.fullname));
    check("the midwife worklist leaves out doctor services", !(await call("POST", "/lab-requests/search", midwife, { view: "in_progress" })).body.rows?.some((row) => row.serviceType === "consultation"));
    check("the reviewed request is under closed", (await call("POST", "/lab-requests/search", midwife, { view: "closed" })).body.rows?.some((row) => row._id === labId));
    await MedicalRecord.updateOne({ _id: record._id }, { $set: { deletedAt: new Date() } });
    check("a deleted record's request leaves the worklist", !(await call("POST", "/lab-requests/search", bhw, { view: "in_progress" })).body.rows?.some((row) => row._id === open.body.labRequest._id));
    check("and cannot be changed (404)", (await call("POST", `/lab-requests/${open.body.labRequest._id}/progress`, bhw, { status: "processing" })).status === 404);
    check("residents cannot use the worklist (403)", (await call("POST", "/lab-requests/search", residentToken, {})).status === 403);
  } catch (error) {
    check("suite ran without throwing", false, error.stack);
  }
  await finish(harness, tally);
})();
