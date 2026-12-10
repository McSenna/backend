"use strict";

// Dispensed lines on the staff record carry the item's current inventory name, so a
// renamed or cleaned-up item reads right; the saved snapshot stays untouched.
const assert = require("node:assert/strict");
const { withCurrentNames } = require("../../services/medicalRecord/dispensedNames");

const ITEM_A = "6a0000000000000000000a01";
const ITEM_B = "6a0000000000000000000b02";
const line = (item, itemName) => ({ item, itemName, unit: "tablets", quantity: 2, batchNumbers: ["TEST-B1"] });

const names = new Map([[ITEM_A, "Ibuprofen 200 mg tablet"]]);
const [found, missing] = withCurrentNames([line(ITEM_A, "Ibuprofen test-123"), line(ITEM_B, "Old supply")], names);

assert.equal(found.currentName, "Ibuprofen 200 mg tablet", "an item still in inventory gets its current name");
assert.equal(found.itemName, "Ibuprofen test-123", "the saved snapshot is kept as it was");
assert.equal(missing.currentName, null, "an item no longer in inventory has no current name");
assert.deepEqual(withCurrentNames(undefined, names), [], "a record with nothing given has no lines");

const objectIdLike = { toString: () => ITEM_A };
assert.equal(withCurrentNames([line(objectIdLike, "x")], names)[0].currentName, "Ibuprofen 200 mg tablet", "ObjectId item references match by their string form");

console.log("dispensedNames: ok");
