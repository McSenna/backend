"use strict";

// Completing an appointment may deduct medicines only. Vaccines, supplies and
// every other category are refused, and the refusal leaves nothing behind.
const { createChecker, startHarness, createUser, finish, DAY_MS } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const InventoryItem = require("../../models/InventoryItem");
const InventoryBatch = require("../../models/InventoryBatch");
const InventoryTransaction = require("../../models/InventoryTransaction");

const RECORD = { assessment: "Test assessment", healthStatus: "good", serviceDetails: { chiefComplaint: "Test complaint" } };

const makeItem = async (name, category, stock = 10) => {
  const item = await InventoryItem.create({
    name, category, unit: "pieces", reorderLevel: 1, currentStock: 0, isActive: true,
  });
  const batch = await InventoryBatch.create({
    item: item._id,
    batchNumber: `${category.toUpperCase()}-LOT-1`,
    quantityReceived: stock,
    quantityRemaining: stock,
    expiryDate: new Date(Date.now() + 365 * DAY_MS),
    status: "active",
  });
  await InventoryItem.updateOne({ _id: item._id }, { currentStock: stock, nearestExpiry: batch.expiryDate });
  return item;
};

const stockOf = async (id) => (await InventoryItem.findById(id).lean()).currentStock;

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  const { request } = harness;

  try {
    const { user: resident } = await createUser("resident");
    const { token: doctorToken } = await createUser("doctor");

    const visitToday = () =>
      Appointment.create({
        resident: resident._id,
        consultationType: "general_checkup",
        status: "confirmed",
        slotStart: new Date(Date.now() - 60 * 1000),
        ageTier: 6,
        prioritySortKey: 6,
      });
    const complete = (id, inventoryItems) =>
      request(`/appointments/${id}/complete`, {
        method: "POST",
        token: doctorToken,
        body: { medicalRecord: RECORD, inventoryItems },
      });

    console.log("\nA medicine is deducted");
    const paracetamol = await makeItem("Test Paracetamol", "medicine", 20);
    const okVisit = await visitToday();
    const done = await complete(okVisit._id, [{ inventoryItemId: String(paracetamol._id), quantity: 3 }]);
    check("the visit completes", done.status === 201, JSON.stringify(done.body));
    check("the medicine stock drops by 3", (await stockOf(paracetamol._id)) === 17);
    const record = await MedicalRecord.findOne({ appointment: okVisit._id }).lean();
    check("the record lists the medicine", record?.itemsGiven?.[0]?.category === "medicine");

    for (const category of ["vaccine", "supply", "equipment", "maternal", "other"]) {
      console.log(`\nCategory "${category}" is refused`);
      const medicine = await makeItem(`Test medicine with ${category}`, "medicine", 10);
      const other = await makeItem(`Test ${category}`, category, 10);
      const visit = await visitToday();
      const refused = await complete(visit._id, [
        { inventoryItemId: String(medicine._id), quantity: 2 },
        { inventoryItemId: String(other._id), quantity: 1 },
      ]);
      check("the request is refused with 400", refused.status === 400, JSON.stringify(refused.body));
      check("the message names the item", (refused.body.message ?? "").includes(`Test ${category}`));
      check("the medicine is not deducted", (await stockOf(medicine._id)) === 10);
      check(`the ${category} is not deducted`, (await stockOf(other._id)) === 10);
      check("no stock movement was written", (await InventoryTransaction.countDocuments({ relatedAppointment: visit._id })) === 0);
      check("no medical record was filed", (await MedicalRecord.countDocuments({ appointment: visit._id })) === 0);
      check("the visit is still open", (await Appointment.findById(visit._id).lean()).status === "confirmed");
    }
  } catch (error) {
    check("unexpected error", false, error.stack);
  }

  await finish(harness, tally);
})();
