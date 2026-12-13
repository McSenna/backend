"use strict";

// Prescriptions and lab requests saved while completing a visit: all or
// nothing with the record, refused for roles that may not order them.
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");
const SystemLog = require("../../models/SystemLog");

const RECORD = { assessment: "Test assessment", healthStatus: "good", serviceDetails: { gestationalAgeWeeks: 12, chiefComplaint: "Test complaint" } };
const LINE = { genericName: "Paracetamol", strength: "500 mg", dose: "1 tablet", route: "oral", frequency: "Every 6 hours", duration: "3 days" };

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  const { request } = harness;

  try {
    const { user: resident } = await createUser("resident");
    const { token: doctor } = await createUser("doctor");
    const { token: midwife } = await createUser("midwife");

    const visitToday = (consultationType) =>
      Appointment.create({
        resident: resident._id,
        consultationType,
        status: "confirmed",
        slotStart: new Date(Date.now() - 60 * 1000),
        ageTier: 6,
        prioritySortKey: 6,
      });
    const complete = (id, token, orders) =>
      request(`/appointments/${id}/complete`, { method: "POST", token, body: { medicalRecord: RECORD, orders } });
    const nothingSaved = async (visit) =>
      (await MedicalRecord.countDocuments({ appointment: visit._id })) === 0 &&
      (await Appointment.findById(visit._id)).status === "confirmed" &&
      (await Prescription.countDocuments({ appointment: visit._id })) === 0 &&
      (await LabRequest.countDocuments({ appointment: visit._id })) === 0;

    console.log("\nThe doctor completes a visit with a prescription and a lab test");
    const visit = await visitToday("general_checkup");
    const done = await complete(visit._id, doctor, { prescriptions: [{ items: [LINE], notes: "TEST care team note" }], labRequests: [{ testName: "Complete blood count" }] });
    check("the visit completes (201)", done.status === 201, JSON.stringify(done.body).slice(0, 300));
    const record = await MedicalRecord.findOne({ appointment: visit._id }).lean();
    const prescription = await Prescription.findOne({ medicalRecord: record?._id }).lean();
    const lab = await LabRequest.findOne({ medicalRecord: record?._id }).lean();
    check("the prescription is issued at once", prescription?.status === "issued" && Boolean(prescription.issuedAt));
    check("the prescription links the record, visit and patient", String(prescription?.appointment) === String(visit._id) && String(prescription?.resident) === String(resident._id));
    check("the lab request starts as ordered", lab?.status === "ordered");
    check("the response carries both orders", done.body.orders?.prescriptions?.length === 1 && done.body.orders?.labRequests?.length === 1);
    check("the response leaves out retry keys", !("requestKey" in (done.body.orders?.prescriptions?.[0] ?? {})));
    await settle();
    const log = await SystemLog.findOne({ action: "PRESCRIPTION_ISSUED", resourceId: String(prescription?._id) }).lean();
    check("the issue is in the system log", Boolean(log));
    check("the log names no medicine", !JSON.stringify(log ?? {}).includes("Paracetamol"));

    console.log("\nA bad prescription line completes nothing");
    const badVisit = await visitToday("general_checkup");
    const bad = await complete(badVisit._id, doctor, { prescriptions: [{ items: [{ ...LINE, dose: "" }] }] });
    check("the request is refused (422)", bad.status === 422, `status ${bad.status}`);
    check("the error names the field", Boolean(bad.body.fieldErrors?.["orders.prescriptions.0.items.0.dose"]), JSON.stringify(bad.body));
    check("no record, completion or order was saved", await nothingSaved(badVisit));

    console.log("\nThe midwife may request labs but not prescribe");
    const prenatal = await visitToday("prenatal");
    const refused = await complete(prenatal._id, midwife, { prescriptions: [{ items: [LINE] }] });
    check("a midwife prescription is refused (403)", refused.status === 403, `status ${refused.status}`);
    check("the refused visit stays open with nothing saved", await nothingSaved(prenatal));
    const withLab = await complete(prenatal._id, midwife, { labRequests: [{ testName: "Urinalysis", instructions: "Bring a morning sample." }] });
    check("a midwife lab request completes the visit (201)", withLab.status === 201, `status ${withLab.status}`);
    check("the prenatal lab request is saved", (await LabRequest.countDocuments({ appointment: prenatal._id, serviceType: "prenatal" })) === 1);

    console.log("\nCompletion without orders is unchanged");
    const plain = await visitToday("consultation");
    const plainDone = await request(`/appointments/${plain._id}/complete`, { method: "POST", token: doctor, body: { medicalRecord: { ...RECORD, serviceDetails: { gestationalAgeWeeks: 12, reasonForConsultation: "Test reason" } } } });
    check("the visit completes (201)", plainDone.status === 201, JSON.stringify(plainDone.body).slice(0, 300));
    check("no orders were made", (await Prescription.countDocuments({ appointment: plain._id })) === 0);
  } catch (error) {
    check("suite ran without throwing", false, error.stack);
  }
  await finish(harness, tally);
})();
