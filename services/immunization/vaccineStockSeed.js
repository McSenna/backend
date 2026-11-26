"use strict";
// Creates the seven routine vaccine items under fixed item codes and receives one lot of each
// through the normal stock-in path, so every receipt is in the movement ledger. Safe to run again:
// an item is found by its code, and a receipt replays instead of adding the same lot twice.
const InventoryItem = require("../../models/InventoryItem");
const { parseCalendarDate } = require("../../utils/calendarDate");
const { SYSTEM_ACTOR } = require("../inventory/movementRecorder");
const { stockIn } = require("../inventory/stockInService");
const { todayManila } = require("./calendar");

const QUANTITY = 50;

/** One item per schedule vaccine. The codes are what config/immunizationVisit.js links. */
const VACCINE_ITEMS = Object.freeze([
  { key: "bcg", itemCode: "VX-BCG", name: "BCG vaccine", genericName: "Bacillus Calmette-Guerin" },
  { key: "hepb", itemCode: "VX-HEPB", name: "Hepatitis B vaccine (birth dose)", genericName: "Hepatitis B vaccine" },
  { key: "penta", itemCode: "VX-PENTA", name: "Pentavalent vaccine (DPT-HepB-Hib)", genericName: "DTwP-HepB-Hib" },
  { key: "opv", itemCode: "VX-OPV", name: "Oral polio vaccine (bOPV)", genericName: "Bivalent oral polio vaccine" },
  { key: "ipv", itemCode: "VX-IPV", name: "Inactivated polio vaccine (IPV)", genericName: "Inactivated polio vaccine" },
  { key: "pcv", itemCode: "VX-PCV", name: "Pneumococcal conjugate vaccine (PCV)", genericName: "Pneumococcal conjugate vaccine" },
  { key: "mmr", itemCode: "VX-MMR", name: "Measles, mumps, rubella vaccine (MMR)", genericName: "Measles, mumps and rubella vaccine" },
]);

const isDay = (value) => typeof value === "string" && Boolean(parseCalendarDate(value));

/** Every problem with the lots file, so all of them can be fixed in one pass. */
const lotProblems = (file, today = todayManila()) => {
  const problems = [];
  if (file.receivedOn && (!isDay(file.receivedOn) || file.receivedOn > today)) problems.push("receivedOn must be a real YYYY-MM-DD day, not in the future.");
  for (const { key } of VACCINE_ITEMS) {
    const entry = file.lots?.[key] ?? {};
    if (!String(entry.lot ?? "").trim()) problems.push(`${key}: the lot number is blank.`);
    if (!isDay(entry.expires)) problems.push(`${key}: expires must be a real YYYY-MM-DD day.`);
    else if (entry.expires < today) problems.push(`${key}: expires ${entry.expires} is already past.`);
  }
  return problems;
};

// One receipt per item and lot; the stock-in replay guard accepts letters, digits, - and _.
const operationIdOf = (itemCode, lot) => `vxstock-${itemCode}-${lot}`.replace(/[^A-Za-z0-9_-]/g, "-").slice(0, 64);

const findOrCreateItem = async (definition, apply) => {
  const existing = await InventoryItem.findOne({ itemCode: definition.itemCode });
  if (existing || !apply) return { item: existing, created: false };
  const item = await InventoryItem.create({
    itemCode: definition.itemCode,
    name: definition.name,
    genericName: definition.genericName,
    category: "vaccine",
    unit: "doses",
    reorderLevel: 10,
    storageCondition: "refrigerated",
  });
  return { item, created: true };
};

/** Dry run unless `apply` is true. Returns one line per vaccine saying what happened or would happen. */
const addVaccineStock = async (file, { apply = false } = {}) => {
  const problems = lotProblems(file);
  if (problems.length) return { ok: false, problems, lines: [] };
  const lines = [];
  for (const definition of VACCINE_ITEMS) {
    const { lot, expires } = file.lots[definition.key];
    const { item, created } = await findOrCreateItem(definition, apply);
    if (!apply) {
      lines.push(`${definition.itemCode}: ${item ? "item exists" : "would create the item"}, would receive ${QUANTITY} doses of lot ${lot.trim()} (expires ${expires}).`);
      continue;
    }
    const result = await stockIn({
      item,
      actor: SYSTEM_ACTOR,
      payload: {
        quantity: QUANTITY,
        batchNumber: lot.trim(),
        expiryDate: `${expires}T00:00:00.000Z`,
        receivedDate: file.receivedOn ? `${file.receivedOn}T00:00:00.000Z` : undefined,
        source: file.source || "",
        referenceNumber: file.referenceNumber || "",
        reason: "Routine immunization vaccines received",
        storageCondition: "refrigerated",
        operationId: operationIdOf(definition.itemCode, lot.trim()),
      },
    });
    lines.push(`${definition.itemCode}: ${created ? "item created, " : ""}${result.replayed ? "lot already received, nothing added" : `received ${QUANTITY} doses of lot ${lot.trim()}`}; stock now ${result.item.currentStock}.`);
  }
  return { ok: true, problems: [], lines };
};

module.exports = { VACCINE_ITEMS, QUANTITY, lotProblems, addVaccineStock };
