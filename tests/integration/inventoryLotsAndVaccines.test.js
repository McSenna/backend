"use strict";

// Vaccines cannot be deleted, and a BHW can correct a lot number through Edit item. A rename keeps
// past movements as they were recorded and leaves the old and new number in the system log.
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const { STOCK_ITEM_CODES } = require("../../config/immunizationVisit");
const InventoryItem = require("../../models/InventoryItem");
const InventoryBatch = require("../../models/InventoryBatch");
const InventoryTransaction = require("../../models/InventoryTransaction");
const SystemLog = require("../../models/SystemLog");

const EXPIRES = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

const run = async ({ request }, check) => {
  const bhw = await createUser("bhw");
  const doctor = await createUser("doctor");
  const call = (who, path, method = "GET", body) => request(path, { method, token: who.token, body });
  const addItem = async (fields) => (await call(bhw, "/inventory/items", "POST", { unit: "doses", reorderLevel: 1, ...fields })).body.item;

  console.log("\nVaccines stay in the inventory");
  const vaccine = await addItem({ name: "Test vaccine", category: "vaccine" });
  check("a vaccine is marked not deletable", vaccine?.deletable === false, JSON.stringify(vaccine?.deletable));
  const refused = await call(bhw, `/inventory/items/${vaccine._id}`, "DELETE");
  check("deleting a vaccine is refused (409)", refused.status === 409 && /Vaccines cannot be deleted/.test(refused.body.message), `${refused.status} ${refused.body.message}`);
  check("  and it is still active", (await InventoryItem.findById(vaccine._id).lean()).isActive === true);

  const linked = await addItem({ name: "Linked stock", category: "supply" });
  const linkedCode = (await InventoryItem.findById(linked._id).lean()).itemCode;
  STOCK_ITEM_CODES.bcg.push(linkedCode);
  const linkedRefused = await call(bhw, `/inventory/items/${linked._id}`, "DELETE");
  check("an item the immunization screen draws from is refused too, whatever its category", linkedRefused.status === 409, `${linkedRefused.status}`);
  STOCK_ITEM_CODES.bcg.pop();

  const medicine = await addItem({ name: "Test medicine", category: "medicine" });
  check("a medicine is marked deletable", medicine?.deletable === true);
  const deleted = await call(bhw, `/inventory/items/${medicine._id}`, "DELETE");
  check("a medicine can still be deleted (200)", deleted.status === 200 && deleted.body.message === "Item deleted.", `${deleted.status} ${deleted.body.message}`);

  console.log("\nA BHW corrects a lot number");
  const itemId = vaccine._id;
  await call(bhw, `/inventory/items/${itemId}/stock-in`, "POST", { quantity: 10, batchNumber: "OLD-LOT", expiryDate: EXPIRES });
  await call(bhw, `/inventory/items/${itemId}/stock-in`, "POST", { quantity: 5, batchNumber: "OTHER-LOT", expiryDate: EXPIRES });
  const lots = await InventoryBatch.find({ item: itemId }).lean();
  const oldLot = lots.find((lot) => lot.batchNumber === "OLD-LOT");
  const movementsBefore = await InventoryTransaction.find({ item: itemId }).lean();

  const renamed = await call(bhw, `/inventory/items/${itemId}`, "PATCH", { reorderLevel: 3, lots: [{ batchId: String(oldLot._id), batchNumber: "  NEW-LOT " }] });
  check("the edit saves (200)", renamed.status === 200, `${renamed.status} ${renamed.body.message}`);
  check("the lot now has the new, trimmed number", (await InventoryBatch.findById(oldLot._id).lean()).batchNumber === "NEW-LOT");
  check("the item edit in the same request saved too", (await InventoryItem.findById(itemId).lean()).reorderLevel === 3);
  check("the response carries the renamed lot", renamed.body.item?.batches?.some((lot) => lot.batchNumber === "NEW-LOT"));
  const movementsAfter = await InventoryTransaction.find({ item: itemId }).lean();
  check("past movements keep the lot they were recorded with", JSON.stringify(movementsAfter) === JSON.stringify(movementsBefore));
  const log = await SystemLog.findOne({ action: "INVENTORY_ITEM_UPDATED", resourceId: itemId }).sort({ _id: -1 }).lean();
  check("the system log keeps the old and new number", log?.metadata?.lots?.[0]?.from === "OLD-LOT" && log?.metadata?.lots?.[0]?.to === "NEW-LOT", JSON.stringify(log?.metadata));

  const snapshot = async () => JSON.stringify([await InventoryBatch.find({ item: itemId }).sort({ _id: 1 }).lean(), await InventoryItem.findById(itemId).lean()]);
  const before = await snapshot();
  const attempts = [
    ["a number another lot already has (409)", 409, { name: "Should not save", lots: [{ batchId: String(oldLot._id), batchNumber: "OTHER-LOT" }] }],
    ["a blank lot number (400)", 400, { lots: [{ batchId: String(oldLot._id), batchNumber: "   " }] }],
    ["a lot from another item (404)", 404, { lots: [{ batchId: String(medicine._id), batchNumber: "X" }] }],
    ["lots that are not a list (400)", 400, { lots: "NEW" }],
  ];
  for (const [label, status, body] of attempts) {
    const res = await call(bhw, `/inventory/items/${itemId}`, "PATCH", body);
    check(`refuses ${label}`, res.status === status, `${res.status} ${res.body.message}`);
  }
  check("  and none of them changed the item or its lots", (await snapshot()) === before);
  check("a doctor may not rename a lot", (await call(doctor, `/inventory/items/${itemId}`, "PATCH", { lots: [{ batchId: String(oldLot._id), batchNumber: "DOC" }] })).status === 403);

  const restock = await call(bhw, `/inventory/items/${itemId}/stock-in`, "POST", { quantity: 2, batchNumber: "NEW-LOT", expiryDate: EXPIRES });
  check("new stock under the renamed number joins that lot", restock.status === 200 && (await InventoryBatch.findById(oldLot._id).lean()).quantityRemaining === 12);
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("suite ran without an unexpected error", false, error?.stack);
  }
  await finish(harness, tally);
})();
