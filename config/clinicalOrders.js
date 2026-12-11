"use strict";

// Prescriptions and laboratory requests. MaslogCare records what a clinician
// decided; it never suggests a medicine, a dose or a test, keeps no pharmacy
// stock for prescriptions and does not run the outside laboratory's work.
// Medicine handed out at the health center is recorded separately, as
// "Medicines given" on the medical record (MedicalRecord.itemsGiven).

// Doctor services only: prescribing is the doctor's (kape, 2026-12-11).
const PRESCRIPTION_SERVICES = Object.freeze(["general_checkup", "consultation"]);
// The doctor and the midwife request tests for the services they run.
// Immunization and BP checking have no laboratory step.
const LAB_REQUEST_SERVICES = Object.freeze(["general_checkup", "consultation", "prenatal"]);

const PRESCRIBER_ROLES = Object.freeze(["doctor"]);
const LAB_ORDERING_ROLES = Object.freeze(["doctor", "midwife"]);
// The BHW records progress and types in outside results; a clinician reviews them.
const LAB_PROGRESS_ROLES = Object.freeze(["doctor", "midwife", "bhw"]);

const PRESCRIPTION_STATUSES = Object.freeze(["draft", "issued", "discontinued", "completed"]);
const PRESCRIPTION_TRANSITIONS = Object.freeze({
  draft: Object.freeze(["issued"]),
  issued: Object.freeze(["discontinued", "completed"]),
  discontinued: Object.freeze([]),
  completed: Object.freeze([]),
});

const LAB_STATUSES = Object.freeze([
  "ordered",
  "sample_collected",
  "processing",
  "result_available",
  "reviewed",
  "cancelled",
]);
// Outside laboratories do not always report each step, so a request may skip
// ahead but never go back. A result is reviewed or the request is cancelled.
const LAB_TRANSITIONS = Object.freeze({
  ordered: Object.freeze(["sample_collected", "processing", "result_available", "cancelled"]),
  sample_collected: Object.freeze(["processing", "result_available", "cancelled"]),
  processing: Object.freeze(["result_available", "cancelled"]),
  result_available: Object.freeze(["reviewed", "cancelled"]),
  reviewed: Object.freeze([]),
  cancelled: Object.freeze([]),
});
// Steps staff record by hand. result_available is reached by recording a
// result, reviewed by a review and cancelled by a cancellation.
const LAB_PROGRESS_STEPS = Object.freeze(["sample_collected", "processing"]);
// A result may be corrected until a clinician reviews it.
const LAB_RESULT_EDITABLE = Object.freeze(["ordered", "sample_collected", "processing", "result_available"]);

// Fixed list so the record reads the same everywhere; "other" takes a short text.
const MEDICATION_ROUTES = Object.freeze([
  "oral",
  "sublingual",
  "topical",
  "inhaled",
  "nasal",
  "eye",
  "ear",
  "rectal",
  "vaginal",
  "intramuscular",
  "subcutaneous",
  "intravenous",
  "other",
]);

const LIMITS = Object.freeze({
  items: 20,
  genericName: 160,
  brandName: 120,
  strength: 60,
  dose: 60,
  routeOther: 60,
  frequency: 120,
  duration: 60,
  quantity: 9999,
  quantityUnit: 24,
  instructions: 500,
  notes: 2000,
  reason: 500,
  testName: 160,
  labInstructions: 1000,
  performingLab: 120,
  resultSummary: 4000,
  resultValues: 30,
  resultName: 120,
  resultValue: 60,
  resultUnit: 24,
  referenceRange: 60,
  reviewNote: 1000,
  requestKey: 64,
  ordersPerCompletion: 10,
});

module.exports = {
  PRESCRIPTION_SERVICES,
  LAB_REQUEST_SERVICES,
  PRESCRIBER_ROLES,
  LAB_ORDERING_ROLES,
  LAB_PROGRESS_ROLES,
  PRESCRIPTION_STATUSES,
  PRESCRIPTION_TRANSITIONS,
  LAB_STATUSES,
  LAB_TRANSITIONS,
  LAB_PROGRESS_STEPS,
  LAB_RESULT_EDITABLE,
  MEDICATION_ROUTES,
  LIMITS,
};
