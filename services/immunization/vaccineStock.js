"use strict";
// Vaccine stock for the immunization visit screen: which batches of each schedule vaccine can be
// used today, and taking one dose from the batch the midwife chose. Items are found only through
// the item codes in config/immunizationVisit.js, never by name (kape, 2026-11-26).
const InventoryBatch = require("../../models/InventoryBatch");
const InventoryItem = require("../../models/InventoryItem");
const { FACILITY_NAME } = require("../../config/inventoryMovements");
const visitConfig = require("../../config/immunizationVisit");
const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { lockItem, recordMovements } = require("../inventory/movementRecorder");
const { recalculateItemStock } = require("../inventory/stockLedger");
const { todayManila } = require("./calendar");

/** The batch's last usable day in Manila, or null when no expiry was recorded. */
const expiresOn = (batch) => (batch.expiryDate ? todayManila(new Date(batch.expiryDate)) : null);

const isUsable = (batch, today) =>
  batch.status === "active" && batch.quantityRemaining > 0 && (!batch.expiryDate || expiresOn(batch) >= today);

const codesFor = (vaccineKey) => visitConfig.STOCK_ITEM_CODES[vaccineKey] ?? [];

const loadItems = (vaccineKey, session) =>
  InventoryItem.find({ itemCode: { $in: codesFor(vaccineKey) }, isActive: true }).session(session).lean();

/** Usable batches per vaccine key, first to expire first. A vaccine with no linked item has none. */
const loadVaccineStock = async (vaccineKeys, today, session = null) => {
  const stock = {};
  for (const vaccineKey of vaccineKeys) {
    const items = await loadItems(vaccineKey, session);
    const batches = items.length
      ? await InventoryBatch.find({ item: { $in: items.map((item) => item._id) }, status: "active", quantityRemaining: { $gt: 0 } }).session(session).lean()
      : [];
    stock[vaccineKey] = batches
      .filter((batch) => isUsable(batch, today))
      .map((batch) => ({
        batchId: String(batch._id),
        batchNumber: batch.batchNumber,
        expiresOn: expiresOn(batch),
        quantity: batch.quantityRemaining,
      }))
      .sort((a, b) => (a.expiresOn ?? "9999").localeCompare(b.expiresOn ?? "9999") || a.batchNumber.localeCompare(b.batchNumber));
  }
  return stock;
};

/**
 * Every batch number ever stocked for each vaccine, newest expiry first, for correcting a dose
 * recorded earlier: a batch used up or expired since then is still a valid answer (2026-11-26).
 */
const loadVaccineBatchNumbers = async (vaccineKeys, session = null) => {
  const numbers = {};
  for (const vaccineKey of vaccineKeys) {
    const items = await loadItems(vaccineKey, session);
    const batches = items.length ? await InventoryBatch.find({ item: { $in: items.map((item) => item._id) } }).select("batchNumber expiryDate").session(session).lean() : [];
    numbers[vaccineKey] = [...new Set(batches
      .sort((a, b) => (expiresOn(b) ?? "").localeCompare(expiresOn(a) ?? ""))
      .map((batch) => batch.batchNumber))];
  }
  return numbers;
};

const stockChanged = (message) => conflict(message, ERROR_CODES.CONFLICT);

/**
 * Takes one dose from the chosen batch inside the caller's transaction, with the same item lock
 * and movement record as any other release. Throws when the batch is not this vaccine's, or was
 * used up or expired since the screen opened, so the whole visit save is undone.
 */
const releaseVaccineDose = async ({ batchId, vaccineKey, vaccineName, today, actor, links, session }) => {
  const batch = await InventoryBatch.findById(batchId).session(session).lean();
  const items = await loadItems(vaccineKey, session);
  const item = batch && items.find((candidate) => String(candidate._id) === String(batch.item));
  if (!item) throw stockChanged(`The batch chosen for ${vaccineName} is not in its stock. Reload the visit and choose again.`);
  const locked = await lockItem(item._id, session);
  if (!isUsable(batch, today)) throw stockChanged(`Batch ${batch.batchNumber} of ${vaccineName} was used up or has expired. Choose another batch.`);
  const before = await recalculateItemStock(item._id, session);
  const applied = await InventoryBatch.findOneAndUpdate(
    { _id: batch._id, status: "active", quantityRemaining: { $gte: 1 } },
    { $inc: { quantityRemaining: -1 } },
    { returnDocument: "after", session },
  );
  if (!applied) throw stockChanged(`Batch ${batch.batchNumber} of ${vaccineName} was just used up. Choose another batch.`);
  if (applied.quantityRemaining === 0) await InventoryBatch.updateOne({ _id: applied._id }, { status: "depleted" }, { session });
  const [movement] = await recordMovements({
    item: locked,
    actor,
    session,
    lines: [{
      batch: applied._id,
      batchNumber: applied.batchNumber,
      type: "STOCK_OUT",
      status: "issued",
      quantity: 1,
      previousStock: before.currentStock,
      newStock: Math.max(0, before.currentStock - 1),
      reason: "Given at an immunization visit",
      source: FACILITY_NAME,
      destinationName: "Immunization",
      recipientDesignation: "Patient",
      relatedPatient: links.patientId ?? null,
      relatedAppointment: links.appointmentId ?? null,
      relatedMedicalRecord: links.medicalRecordId ?? null,
    }],
  });
  await recalculateItemStock(item._id, session);
  return { item: locked, batchNumber: applied.batchNumber, expiryDate: applied.expiryDate ?? null, movement };
};

module.exports = { loadVaccineStock, loadVaccineBatchNumbers, releaseVaccineDose, expiresOn };
