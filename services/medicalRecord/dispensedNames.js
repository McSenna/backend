"use strict";

const InventoryItem = require("../../models/InventoryItem");

// Staff see a dispensed item under its current inventory name, so a renamed or
// cleaned-up item reads right. The saved snapshot (itemName) is never changed.

const idText = (value) => (value == null ? "" : String(value));

/** Each line plus `currentName`: the inventory item's name today, or null when the item is gone. */
const withCurrentNames = (itemsGiven, nameById) =>
  (itemsGiven ?? []).map((line) => ({ ...line, currentName: nameById.get(idText(line.item)) ?? null }));

/** One read for every item on the record. Inactive items keep their name. */
const currentItemNames = async (itemsGiven) => {
  const ids = [...new Set((itemsGiven ?? []).map((line) => idText(line.item)).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const items = await InventoryItem.find({ _id: { $in: ids } }).select("name").lean();
  return new Map(items.map((item) => [idText(item._id), item.name]));
};

module.exports = { withCurrentNames, currentItemNames };
