"use strict";

const InventoryBatch = require("../../models/InventoryBatch");
const { serializeBatch } = require("./inventory.serializers");

/** The lots that still hold stock, next to be used first, plus the lead lot's number for the item row. */
const stockedBatchFields = async (itemId) => {
  const batches = await InventoryBatch.find({ item: itemId, quantityRemaining: { $gt: 0 } })
    .sort({ expiryDate: 1, receivedDate: 1 })
    .populate("supplier", "name")
    .lean();
  const lead = batches.find((batch) => batch.status === "active") || batches[0] || null;
  return { batchNumber: lead?.batchNumber || "", batches: batches.map(serializeBatch) };
};

module.exports = { stockedBatchFields };
