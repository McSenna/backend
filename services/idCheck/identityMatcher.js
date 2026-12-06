"use strict";

// Compares what a resident typed with what the front of their ID shows. The ID
// type and number are not typed: they are only reported as found or not.
// This checks that the details belong to the ID; it does not prove the ID is
// genuine. Pure: no I/O.

const { tokensOf } = require("./textNormalize");
const {
  compareName,
  compareMiddleName,
  compareSuffix,
  compareBirthDate,
} = require("./fieldCompare");
const { ID_MATCH_RULES } = require("../../config/idCheck");

/** Fields whose mismatch fails the check outright. */
const HIGH_PRIORITY = ["firstName", "lastName", "birthDate"];
/** Fields that must match (or, for the ID number, be found clearly) for a verified result. */
const REQUIRED_MATCH = ["firstName", "lastName", "birthDate", "idNumber"];

// Found on the ID: "match"; read faintly: "uncertain", so staff confirm it; not found: "missing".
const foundOnId = (shownField) => {
  if (!shownField?.value) return "missing";
  return shownField.confidence < ID_MATCH_RULES.minMismatchConfidence ? "uncertain" : "match";
};

// A mismatch read with low confidence may be the OCR's mistake, not the resident's.
const softenLowConfidence = (result, shown) =>
  result === "mismatch" && shown && shown.confidence < ID_MATCH_RULES.minMismatchConfidence ? "uncertain" : result;

const isUnreadable = (extraction) =>
  extraction.wordCount < ID_MATCH_RULES.minWords || extraction.confidence < ID_MATCH_RULES.minPageConfidence;

/**
 * details: { firstName, middleName, lastName, suffix, birthDate ("YYYY-MM-DD") }
 * extraction: { fields, text, confidence (0 to 1), wordCount } from the OCR read.
 */
const matchIdentity = (details, extraction) => {
  if (isUnreadable(extraction)) return { status: "unreadable", fields: [] };
  const shown = extraction.fields ?? {};
  const textTokens = tokensOf(extraction.text);
  const value = (key) => shown[key]?.value ?? "";
  const raw = {
    firstName: compareName(details.firstName, value("firstName"), textTokens, { exact: false }),
    lastName: compareName(details.lastName, value("lastName"), textTokens, { exact: true }),
    middleName: compareMiddleName(details.middleName, value("middleName"), textTokens),
    suffix: compareSuffix(details.suffix, value("suffix")),
    birthDate: compareBirthDate(details.birthDate, value("birthDate"), extraction.text),
    idNumber: foundOnId(shown.idNumber),
    idType: foundOnId(shown.idType),
  };
  const fields = Object.entries(raw).map(([field, result]) => ({
    field,
    result: softenLowConfidence(result, shown[field]),
    ...(shown[field] ? { idValue: shown[field].value, confidence: shown[field].confidence } : {}),
  }));
  const resultOf = (field) => fields.find((item) => item.field === field).result;
  let status = "partial";
  if (HIGH_PRIORITY.some((field) => resultOf(field) === "mismatch")) status = "failed";
  else if (REQUIRED_MATCH.every((field) => resultOf(field) === "match") && !fields.some((item) => item.result === "mismatch")) {
    status = "verified";
  }
  return { status, fields };
};

module.exports = { matchIdentity, HIGH_PRIORITY };
