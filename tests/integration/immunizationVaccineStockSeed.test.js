"use strict";
// The routine vaccines, 50 doses each (kape, 2026-11-26): blank or past lots are refused, a dry run
// writes nothing, a real run creates the seven VX- items and receives each lot through the ledger,
// and running it again adds nothing. Lot numbers here are invented test values.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const h = require("./helpers/medicalRecordHarness");
const InventoryItem = require("../../models/InventoryItem");
const InventoryTransaction = require("../../models/InventoryTransaction");
const { STOCK_ITEM_CODES } = require("../../config/immunizationVisit");
const { addDays, todayManila } = require("../../services/immunization/calendar");
const { loadVaccineStock } = require("../../services/immunization/vaccineStock");
const { VACCINE_ITEMS, addVaccineStock, lotProblems } = require("../../services/immunization/vaccineStockSeed");

(async () => {
  let failed = false;
  try {
    await h.setupWithFixtures();
    const today = todayManila();
    const expires = addDays(today, 300);
    const lots = Object.fromEntries(VACCINE_ITEMS.map(({ key }) => [key, { lot: `TEST-${key.toUpperCase()}-001`, expires }]));
    const file = { receivedOn: today, source: "Test supplier", referenceNumber: "TEST-DR-1", lots };

    // 1. Blank or past lots are refused before anything is written.
    assert.equal(lotProblems({ lots: {} }).length, 14);
    assert.match(lotProblems({ lots: { ...lots, mmr: { lot: "TEST-MMR", expires: addDays(today, -1) } } })[0], /mmr: expires .* already past/);
    assert.equal((await addVaccineStock({ lots: {} }, { apply: true })).ok, false);

    // 2. The item codes are the ones the visit screen is linked to.
    for (const { key, itemCode } of VACCINE_ITEMS) assert.deepEqual(STOCK_ITEM_CODES[key], [itemCode]);

    // 3. A dry run only reports.
    const dry = await addVaccineStock(file);
    assert.equal(dry.lines.length, 7);
    assert.equal(await InventoryItem.countDocuments({}), 0);

    // 4. A real run: seven items, 50 doses each, every receipt in the ledger as a system entry.
    const first = await addVaccineStock(file, { apply: true });
    assert.equal(first.ok, true, JSON.stringify(first));
    const items = await InventoryItem.find({ itemCode: /^VX-/ }).lean();
    assert.equal(items.length, 7);
    assert.ok(items.every((item) => item.currentStock === 50 && item.category === "vaccine" && item.unit === "doses"));
    const receipts = await InventoryTransaction.find({ type: "STOCK_IN" }).lean();
    assert.equal(receipts.length, 7);
    assert.ok(receipts.every((row) => row.quantity === 50 && row.recordedBySystem && row.source === "Test supplier"));

    // 5. Running it again adds nothing.
    const again = await addVaccineStock(file, { apply: true });
    assert.ok(again.lines.every((line) => line.includes("nothing added")), again.lines.join("\n"));
    assert.equal(await InventoryTransaction.countDocuments({ type: "STOCK_IN" }), 7);
    assert.ok((await InventoryItem.find({ itemCode: /^VX-/ }).lean()).every((item) => item.currentStock === 50));

    // 6. The visit screen now offers each lot.
    const stock = await loadVaccineStock(VACCINE_ITEMS.map(({ key }) => key), today);
    for (const { key } of VACCINE_ITEMS) assert.deepEqual(stock[key].map((batch) => [batch.batchNumber, batch.quantity, batch.expiresOn]), [[`TEST-${key.toUpperCase()}-001`, 50, expires]]);

    console.log("Vaccine stock seed passed");
  } catch (error) {
    failed = true;
    console.error(error);
  }
  await h.finish(failed);
})();
