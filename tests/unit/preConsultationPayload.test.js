"use strict";

// Reading the initial pre-consultation answers: what is kept, what is refused,
// and that no message repeats what the resident typed.

const assert = require("node:assert/strict");
const { readPreConsultation } = require("../../services/preConsultation/preConsultationPayload");
const { PRE_CONSULTATION_DETAILS_MAX_LENGTH } = require("../../config/preConsultation");

const valid = () => ({
  medicalHistory: { answer: "yes", details: "  Synthetic condition  " },
  currentMedications: { answer: "no", details: "ignored because the answer is no" },
  allergies: { answer: "unsure" },
});

const refusal = (body) => {
  try {
    readPreConsultation(body);
  } catch (error) {
    return error;
  }
  assert.fail("expected the payload to be refused");
};

const read = readPreConsultation(valid());
assert.deepEqual(read, {
  medicalHistory: { answer: "yes", details: "Synthetic condition" },
  currentMedications: { answer: "no", details: "" },
  allergies: { answer: "unsure", details: "" },
}, "keeps trimmed details only with yes");

const smuggled = readPreConsultation({ ...valid(), resident: "someone-else", completedAt: "2020-01-01", preConsultationStatus: "required" });
assert.deepEqual(Object.keys(smuggled).sort(), ["allergies", "currentMedications", "medicalHistory"], "reads only the three questions");

assert.deepEqual(readPreConsultation({ ...valid(), allergies: { answer: " NO " } }).allergies, { answer: "no", details: "" }, "answers are case and space tolerant");

for (const body of [null, undefined, "text", [], 42]) {
  const error = refusal(body);
  assert.equal(error.statusCode, 422);
  assert.deepEqual(Object.keys(error.details.fieldErrors).sort(), ["allergies", "currentMedications", "medicalHistory"], `every question is reported for ${JSON.stringify(body)}`);
}

const unknownAnswer = refusal({ ...valid(), allergies: { answer: "maybe" } });
assert.deepEqual(Object.keys(unknownAnswer.details.fieldErrors), ["allergies"], "an unknown answer is refused");
assert.equal(unknownAnswer.code, "VALIDATION_ERROR");

const missingDetails = refusal({ ...valid(), medicalHistory: { answer: "yes", details: "   " } });
assert.match(missingDetails.details.fieldErrors.medicalHistory, /No or Not sure/, "yes needs details, and the message says how to fix it");

const secret = "x".repeat(PRE_CONSULTATION_DETAILS_MAX_LENGTH + 1);
const tooLong = refusal({ ...valid(), currentMedications: { answer: "yes", details: secret } });
assert.match(tooLong.details.fieldErrors.currentMedications, /1,000 characters/);
assert.ok(!JSON.stringify(tooLong.details).includes(secret), "the typed text is never echoed back");

const atLimit = readPreConsultation({ ...valid(), currentMedications: { answer: "yes", details: "y".repeat(PRE_CONSULTATION_DETAILS_MAX_LENGTH) } });
assert.equal(atLimit.currentMedications.details.length, PRE_CONSULTATION_DETAILS_MAX_LENGTH, "exactly at the limit is accepted");

console.log("Pre-consultation payload assertions passed");
