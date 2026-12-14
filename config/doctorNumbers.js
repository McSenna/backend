"use strict";

// A doctor's License (PRC), PTR and S2 numbers. The doctor types them in their
// own profile and they print on prescriptions, lab requests and record
// summaries (kape, 2026-12-14). Formats differ by city and year, so the rule is
// loose: letters, digits, spaces, dashes, slashes and periods, up to 30
// characters, or blank to leave the printed line empty.

const DOCTOR_NUMBER_FIELDS = Object.freeze({
  licenseNo: "License no.",
  ptrNo: "PTR no.",
  s2No: "S2 no.",
});

const DOCTOR_NUMBER_MAX = 30;
const DOCTOR_NUMBER_PATTERN = /^[A-Za-z0-9 ./-]*$/;

/** The three numbers as an object, each "" when unset. */
const doctorNumbersOf = (user) =>
  Object.fromEntries(Object.keys(DOCTOR_NUMBER_FIELDS).map((field) => [field, String(user?.[field] ?? "").trim()]));

/** What a populate selects to print a signer: name, role and the three numbers. */
const SIGNER_FIELDS = `fullname role ${Object.keys(DOCTOR_NUMBER_FIELDS).join(" ")}`;

module.exports = { DOCTOR_NUMBER_FIELDS, DOCTOR_NUMBER_MAX, DOCTOR_NUMBER_PATTERN, SIGNER_FIELDS, doctorNumbersOf };
