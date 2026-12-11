"use strict";

// Encode-form rules from the record detail rebuild (phase 8, 2026-12-10): a reversed blood
// pressure never saves, and the hand-picked BP classification is no longer stored.
const { getCompletionForm } = require("../../config/medicalRecordFields");
const { validateMedicalRecordInput } = require("../../utils/medicalRecordValidation");

let passed = 0;
let failed = 0;

function check(label, condition, detail) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${label}${detail ? `  -> ${detail}` : ""}`);
  }
}

const reading = (serviceType, serviceDetails) =>
  validateMedicalRecordInput(serviceType, { assessment: "Seen.", healthStatus: "good", serviceDetails });

const ORDER_MESSAGE = "Systolic must be higher than diastolic.";
const namesOrder = (result) => result.errors.some((error) => error.startsWith(ORDER_MESSAGE));

console.log("\nSystolic must be higher than diastolic");
{
  const lower = reading("bp_checking", { systolic: 80, diastolic: 90 });
  check("BP checking refuses 80/90", !lower.ok && namesOrder(lower), lower.errors.join(" "));

  const same = reading("general_checkup", { chiefComplaint: "Cough", systolic: 50, diastolic: 50 });
  check("general checkup refuses 50/50", !same.ok && namesOrder(same), same.errors.join(" "));

  const prenatal = reading("prenatal", { gestationalAgeWeeks: 20, systolic: 90, diastolic: 100 });
  check("prenatal refuses 90/100", namesOrder(prenatal), prenatal.errors.join(" "));

  const normal = reading("bp_checking", { systolic: 120, diastolic: 80 });
  check("BP checking accepts 120/80", normal.ok, normal.errors.join(" "));

  const unusual = reading("consultation", { reasonForConsultation: "Fever", systolic: 100, diastolic: 40 });
  check("an unusual but ordered reading is the app's warning, not a refusal", unusual.ok, unusual.errors.join(" "));

  const half = reading("consultation", { reasonForConsultation: "Fever", systolic: 60 });
  check("one number alone is not compared", !namesOrder(half), half.errors.join(" "));

  const text = reading("bp_checking", { systolic: "90", diastolic: "120" });
  check("numbers sent as text are compared as numbers", namesOrder(text), text.errors.join(" "));

  const outOfRange = reading("bp_checking", { systolic: 20, diastolic: 90 });
  check("a number outside its range reports that, not the order", !namesOrder(outOfRange), outOfRange.errors.join(" "));
}

console.log("\nThe hand-picked reading classification is not stored");
{
  const saved = reading("bp_checking", { systolic: 120, diastolic: 80, readingClassification: "normal" });
  check("a sent classification is dropped", saved.ok && !("readingClassification" in saved.value.serviceDetails), JSON.stringify(saved.value.serviceDetails));

  const field = getCompletionForm("bp_checking").service.find((candidate) => candidate.key === "readingClassification");
  check("the field stays described, so old records keep their wording", Boolean(field && field.options.length), JSON.stringify(field));
  check("the field is marked retired, so forms leave it out", field?.retired === true, JSON.stringify(field));
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
