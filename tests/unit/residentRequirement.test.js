"use strict";

const assert = require("node:assert/strict");
const { isPreConsultationDue } = require("../../services/preConsultation/residentRequirement");

assert.equal(isPreConsultationDue({ preConsultationStatus: "required", medicalRecordCount: 0 }), true,
  "a newly signed-up resident with no record owes the form");
assert.equal(isPreConsultationDue({ preConsultationStatus: "required", medicalRecordCount: 1 }), false,
  "an existing persisted record suppresses the form");
assert.equal(isPreConsultationDue({ preConsultationStatus: "completed", medicalRecordCount: 0 }), false,
  "a completed form remains not due");
assert.equal(isPreConsultationDue({ preConsultationStatus: "", medicalRecordCount: 0 }), true,
  "older accounts without a medical record must complete the form");
assert.equal(isPreConsultationDue({ preConsultationStatus: "", medicalRecordCount: 1 }), false,
  "older accounts with a medical record do not need the form");

console.log("Resident pre-consultation requirement assertions passed");
