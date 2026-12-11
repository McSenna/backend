"use strict";

// The realtime publisher sends each order only where the REST read would:
// drafts to their prescriber, the resident shape to owning residents, nothing
// for a deleted record. Broadcasts are captured instead of sent.
const mongoose = require("mongoose");
const broadcastModule = require("../../realtime/broadcast");

const sent = [];
broadcastModule.broadcast = (resource, action, payload, rooms) => sent.push({ resource, action, payload, rooms });

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const [prescriptionPublisher, labPublisher] = require("../../realtime/publishers/clinicalOrders");
const MedicalRecord = require("../../models/MedicalRecord");
const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");

const LINE = { genericName: "Cetirizine", dose: "1 tablet", route: "oral", frequency: "Once a day" };
const change = (doc, action = "created") => [{ id: String(doc._id), action, updatedKeys: [] }];
const of = (resource) => sent.filter((entry) => entry.resource === resource);

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    const { user: resident } = await createUser("resident");
    const { user: doctor } = await createUser("doctor");
    const record = await MedicalRecord.create({
      resident: resident._id, appointment: new mongoose.Types.ObjectId(), provider: doctor._id, providerRole: "doctor",
      serviceType: "consultation", assessment: "Test assessment", completedAt: new Date(),
    });
    const base = { medicalRecord: record._id, resident: resident._id, serviceType: "consultation", prescriber: doctor._id, prescriberRole: "doctor", items: [LINE], notes: "TEST note" };

    console.log("\nA draft goes to its prescriber only");
    const draft = await Prescription.create({ ...base, status: "draft" });
    await prescriptionPublisher.publish(change(draft));
    check("one staff event, to the prescriber's room", of("prescription").length === 1 && of("prescription")[0].rooms.join() === `user:${doctor._id}`);
    check("no resident event", of("myPrescription").length === 0);

    console.log("\nAn issued prescription reaches readers and the resident");
    sent.length = 0;
    await Prescription.updateOne({ _id: draft._id }, { $set: { status: "issued", issuedAt: new Date() } });
    await prescriptionPublisher.publish(change(draft, "updated"));
    check("staff event goes to the consultation readers", of("prescription")[0]?.rooms.includes("role:doctor") && of("prescription")[0]?.rooms.includes("role:bhw"));
    check("staff event leaves out the retry key", !("requestKey" in (of("prescription")[0]?.payload ?? {})));
    const mine = of("myPrescription")[0];
    check("resident event goes to the resident", mine?.rooms.join() === `user:${resident._id}`);
    check("resident event has no note", mine && !JSON.stringify(mine.payload).includes("TEST note"));

    console.log("\nLab values stay out of resident events until reviewed");
    sent.length = 0;
    const lab = await LabRequest.create({
      medicalRecord: record._id, resident: resident._id, serviceType: "consultation", testName: "Fasting blood sugar",
      requestedBy: doctor._id, requestedByRole: "doctor", status: "result_available",
      result: { summary: "TEST value", values: [], resultDate: new Date(), recordedBy: doctor._id, recordedByRole: "doctor", recordedAt: new Date() },
    });
    await labPublisher.publish(change(lab));
    check("the resident event carries no result", of("myLabRequest")[0]?.payload.result === null);

    console.log("\nA deleted record's orders are not sent");
    sent.length = 0;
    await MedicalRecord.updateOne({ _id: record._id }, { $set: { deletedAt: new Date() } });
    await labPublisher.publish(change(lab, "updated"));
    check("nothing is sent", sent.length === 0, JSON.stringify(sent));

    console.log("\nA discarded draft makes readers reload, without its id");
    await prescriptionPublisher.publish([{ id: String(draft._id), action: "deleted", updatedKeys: [] }]);
    check("staff and residents get a resync with no payload", of("prescription")[0]?.action === "resync" && of("myPrescription")[0]?.action === "resync" && JSON.stringify(sent).indexOf(String(draft._id)) === -1);
  } catch (error) {
    check("suite ran without throwing", false, error.stack);
  }
  await finish(harness, tally);
})();
