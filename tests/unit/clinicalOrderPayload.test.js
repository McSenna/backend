"use strict";

const assert = require("node:assert/strict");
const { readPrescription } = require("../../services/clinicalOrder/prescriptionPayload");
const { readLabRequest, readProgressStep, readLabResult, readReviewNote } = require("../../services/clinicalOrder/labRequestPayload");
const { readReason } = require("../../services/clinicalOrder/payloadReader");

const fieldErrorsOf = (fn) => {
  try {
    fn();
  } catch (error) {
    assert.equal(error.statusCode, 422);
    return error.details.fieldErrors;
  }
  throw new Error("expected a validation error");
};

const line = { genericName: " Paracetamol ", strength: "500 mg", dose: "1 tablet", route: "oral", frequency: "Every 6 hours", duration: "3 days", quantity: "12", quantityUnit: "tablets" };

// A complete prescription: trimmed text, whole-number quantity, unknown keys ignored.
const read = readPrescription({ items: [line], notes: "TEST note", requestKey: "TEST-key-1", status: "issued", prescriber: "x" });
assert.equal(read.items[0].genericName, "Paracetamol");
assert.equal(read.items[0].quantity, 12);
assert.equal(read.items[0].routeOther, "");
assert.equal(read.requestKey, "TEST-key-1");
assert.equal("status" in read || "prescriber" in read, false, "status and prescriber are never read from the body");

// Required parts of a line, and the "other" route.
let errors = fieldErrorsOf(() => readPrescription({ items: [{ route: "other" }] }));
assert.ok(errors["items.0.genericName"] && errors["items.0.dose"] && errors["items.0.frequency"] && errors["items.0.routeOther"]);
errors = fieldErrorsOf(() => readPrescription({ items: [{ ...line, route: "by magic" }] }));
assert.ok(errors["items.0.route"]);
errors = fieldErrorsOf(() => readPrescription({ items: [{ ...line, quantity: "2.5" }] }));
assert.ok(errors["items.0.quantity"]);
assert.equal(readPrescription({ items: [{ ...line, quantity: "" }] }).items[0].quantityUnit, "", "no unit without a quantity");

// Counts and lengths: an over-long value is refused, never cut short, and never echoed.
assert.ok(fieldErrorsOf(() => readPrescription({ items: [] })).items);
assert.ok(fieldErrorsOf(() => readPrescription({ items: Array(21).fill(line) })).items);
const longName = "X".repeat(161);
errors = fieldErrorsOf(() => readPrescription({ items: [{ ...line, genericName: longName }] }));
assert.ok(errors["items.0.genericName"].startsWith("Shorten"));
assert.equal(JSON.stringify(errors).includes(longName), false, "typed text is not repeated in errors");
assert.ok(fieldErrorsOf(() => readPrescription({ items: [{ ...line, dose: 5 }] }))["items.0.dose"], "non-text is refused");

// Lab request.
assert.deepEqual(readLabRequest({ testName: " Complete blood count ", requestKey: "k" }), { testName: "Complete blood count", instructions: "", performingLab: "", requestKey: "k" });
assert.ok(fieldErrorsOf(() => readLabRequest({})).testName);

// Progress steps are only the two hand-recorded ones.
assert.equal(readProgressStep({ status: "processing" }), "processing");
for (const status of ["reviewed", "result_available", "cancelled", "ordered"]) {
  assert.ok(fieldErrorsOf(() => readProgressStep({ status })).status, `${status} is not a progress step`);
}

// Results: a summary or values, dated any day up to today (Manila).
const now = new Date("2026-12-11T15:30:00.000Z"); // 2026-12-11 23:30 in Manila
const result = readLabResult({ values: [{ name: "Hemoglobin", value: "130", unit: "g/L" }], resultDate: "2026-12-11" }, { now });
assert.equal(result.resultDate.toISOString(), "2026-12-11T00:00:00.000Z");
assert.equal(result.values[0].referenceRange, "");
assert.ok(fieldErrorsOf(() => readLabResult({ resultDate: "2026-12-05" }, { now })).summary, "a result needs content");
assert.ok(fieldErrorsOf(() => readLabResult({ summary: "Normal", resultDate: "2026-12-12" }, { now })).resultDate, "no future dates");
assert.equal(readLabResult({ summary: "Normal", resultDate: "2025-06-30" }, { now }).resultDate.toISOString(), "2025-06-30T00:00:00.000Z", "any past day is allowed");
assert.ok(fieldErrorsOf(() => readLabResult({ summary: "Normal", resultDate: "2026-02-30" }, { now })).resultDate, "real dates only");
assert.ok(fieldErrorsOf(() => readLabResult({ summary: "x", values: [{ name: "Hb" }], resultDate: "2026-12-05" }, { now }))["values.0.value"]);

// Reasons are required; review notes are optional.
assert.equal(readReason({ reason: " Finished early " }, "the reason"), "Finished early");
assert.ok(fieldErrorsOf(() => readReason({}, "the reason")).reason);
assert.equal(readReviewNote({ resultRecordedAt: "2026-12-05T01:00:00.000Z" }).reviewNote, "");
assert.ok(fieldErrorsOf(() => readReviewNote({})).resultRecordedAt, "a review names the result it saw");

console.log("Clinical order payloads: required lines, bounded text, no echo, dated results passed");
