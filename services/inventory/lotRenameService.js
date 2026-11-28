"use strict";
// A lot number can be corrected after receipt. Movements and dose records keep the lot text they were
// recorded with, so a rename only changes what later releases record; the system log keeps the old and
// new number side by side for tracing.
const InventoryBatch = require("../../models/InventoryBatch");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { isValidObjectId } = require("../../utils/objectId");
const { lockItem } = require("./movementRecorder");
const { runInTransaction, STOCK_TRANSACTION } = require("./transactionRunner");

const MAX_LOT_LENGTH = 60;
const MAX_RENAMES = 50;

/** Reads `lots: [{ batchId, batchNumber }]` from an item edit. No `lots` means no lot changes. */
const readLotRenames = (raw) => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > MAX_RENAMES) throw badRequest("Lots must be a list of lot number changes.");
  const seen = new Set();
  return raw.map((entry) => {
    const batchId = String(entry?.batchId ?? "");
    const batchNumber = String(entry?.batchNumber ?? "").trim();
    if (!isValidObjectId(batchId)) throw badRequest("A lot in the list is not a valid reference.");
    if (!batchNumber) throw badRequest("A lot number cannot be blank.");
    if (batchNumber.length > MAX_LOT_LENGTH) throw badRequest(`A lot number must be ${MAX_LOT_LENGTH} characters or fewer.`);
    if (seen.has(batchId)) throw badRequest("The same lot is listed twice.");
    seen.add(batchId);
    return { batchId, batchNumber };
  });
};

const duplicateLot = (lotNumber) => conflict(`Lot ${lotNumber} is already recorded for this item. Use a different lot number.`);

/** Only the lots whose number really changes, each checked against every lot the item has ever had. */
const planChanges = (lots, renames) => {
  const byId = new Map(lots.map((lot) => [String(lot._id), lot]));
  const changes = [];
  for (const { batchId, batchNumber } of renames) {
    const lot = byId.get(batchId);
    if (!lot) throw notFound("That lot is not part of this item.");
    if (lot.batchNumber !== batchNumber) changes.push({ batchId, from: lot.batchNumber, to: batchNumber });
  }
  const claimed = new Set();
  for (const change of changes) {
    const taken = lots.some((lot) => String(lot._id) !== change.batchId && lot.batchNumber === change.to);
    if (taken || claimed.has(change.to)) throw duplicateLot(change.to);
    claimed.add(change.to);
  }
  return changes;
};

const applyLotRenames = async ({ itemId, renames, session }) => {
  const lots = await InventoryBatch.find({ item: itemId }).select("batchNumber").session(session).lean();
  const changes = planChanges(lots, renames);
  for (const change of changes) {
    try {
      await InventoryBatch.updateOne({ _id: change.batchId, item: itemId }, { $set: { batchNumber: change.to } }, { session });
    } catch (error) {
      if (error?.code === 11000) throw duplicateLot(change.to);
      throw error;
    }
  }
  return changes;
};

/**
 * Saves the edited item, and with lot changes does it in one transaction behind the item's stock lock:
 * a stock-in finds its lot by number, so it must not run between the check and the rename.
 */
const saveItemAndLots = async (item, renames) => {
  if (renames.length === 0) {
    await item.save();
    return [];
  }
  return runInTransaction(async (session) => {
    await lockItem(item._id, session);
    await item.save({ session });
    return applyLotRenames({ itemId: item._id, renames, session });
  }, STOCK_TRANSACTION);
};

module.exports = { readLotRenames, saveItemAndLots };
