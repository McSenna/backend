"use strict";

const { DOCTOR_NUMBER_FIELDS, DOCTOR_NUMBER_MAX } = require("../../config/doctorNumbers");

// Only doctors fill these in (profileUpdateBuilder refuses anyone else). Every
// other account, and a doctor who has not typed them yet, reads "".
const doctorNumberFields = Object.fromEntries(
  Object.entries(DOCTOR_NUMBER_FIELDS).map(([field, label]) => [
    field,
    { type: String, default: "", trim: true, maxlength: [DOCTOR_NUMBER_MAX, `${label} must not exceed ${DOCTOR_NUMBER_MAX} characters`] },
  ])
);

module.exports = { doctorNumberFields };
