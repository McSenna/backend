"use strict";

// Reads lab requests, progress steps, results and reviews from requests. The
// clinician chooses the test; nothing here suggests one. Results are typed in
// from the outside laboratory's report as text or as named values.

const { LIMITS, LAB_PROGRESS_STEPS } = require("../../config/clinicalOrders");
const { parseCalendarDate } = require("../../utils/calendarDate");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { isPlainObject, createErrors, readText, readRequestKey } = require("./payloadReader");

const sourceOf = (body) => (isPlainObject(body) ? body : {});

const readLabRequest = (body) => {
  const source = sourceOf(body);
  const errors = createErrors();
  const testName = readText(source, "testName", { label: "the test name", max: LIMITS.testName, required: true }, errors);
  const instructions = readText(source, "instructions", { label: "the instructions", max: LIMITS.labInstructions }, errors);
  const performingLab = readText(source, "performingLab", { label: "the laboratory name", max: LIMITS.performingLab }, errors);
  errors.throwIfAny();
  return { testName, instructions, performingLab, requestKey: readRequestKey(source) };
};

const readProgressStep = (body) => {
  const status = typeof sourceOf(body).status === "string" ? sourceOf(body).status.trim() : "";
  const errors = createErrors();
  if (!LAB_PROGRESS_STEPS.includes(status)) errors.add("status", "Choose Sample collected or Processing.");
  errors.throwIfAny();
  return status;
};

const readValue = (raw, index, errors) => {
  const prefix = `values.${index}`;
  if (!isPlainObject(raw)) {
    errors.add(prefix, `Result line ${index + 1} is incomplete. Fill it in or remove it.`);
    return null;
  }
  const text = (key, label, max, required = false) =>
    readText(raw, key, { label, max, required, errorKey: `${prefix}.${key}` }, errors);
  return {
    name: text("name", "what was measured", LIMITS.resultName, true),
    value: text("value", "the value", LIMITS.resultValue, true),
    unit: text("unit", "the unit", LIMITS.resultUnit),
    referenceRange: text("referenceRange", "the reference range", LIMITS.referenceRange),
  };
};

const readValues = (rawValues, errors) => {
  if (rawValues === undefined || rawValues === null) return [];
  if (!Array.isArray(rawValues)) {
    errors.add("values", "Result values could not be read. Enter them again.");
    return [];
  }
  if (rawValues.length > LIMITS.resultValues) {
    errors.add("values", `Enter up to ${LIMITS.resultValues} result values. Put the rest in the result summary.`);
    return [];
  }
  return rawValues.map((raw, index) => readValue(raw, index, errors));
};

// The day on the lab's report, a Manila calendar day kept at UTC midnight like
// encoded visit dates. It cannot be in the future; any past day is allowed,
// since the test may have been done before the request was entered.
const readResultDate = (source, now, errors) => {
  const date = parseCalendarDate(source.resultDate);
  if (!date) {
    errors.add("resultDate", "Enter the result date from the lab report.");
    return null;
  }
  const day = date.toISOString().slice(0, 10);
  if (day > calendarDayIn(now)) {
    errors.add("resultDate", "The result date cannot be in the future. Use the date on the lab report.");
    return null;
  }
  return date;
};

/** A result typed in from the lab's report: a summary, values, or both, and its date. */
const readLabResult = (body, { now = new Date() } = {}) => {
  const source = sourceOf(body);
  const errors = createErrors();
  const summary = readText(source, "summary", { label: "the result summary", max: LIMITS.resultSummary }, errors);
  const values = readValues(source.values, errors);
  const resultDate = readResultDate(source, now, errors);
  const performingLab = readText(source, "performingLab", { label: "the laboratory name", max: LIMITS.performingLab }, errors);
  if (!summary && values.length === 0) errors.add("summary", "Enter the result as a summary or as at least one value.");
  errors.throwIfAny();
  return { summary, values, resultDate, performingLab };
};

/** The review note, and when the reviewed result was recorded (from the screen the clinician read). */
const readReviewNote = (body) => {
  const source = sourceOf(body);
  const errors = createErrors();
  const reviewNote = readText(source, "reviewNote", { label: "the review note", max: LIMITS.reviewNote }, errors);
  const resultRecordedAt = typeof source.resultRecordedAt === "string" ? new Date(source.resultRecordedAt) : null;
  if (!resultRecordedAt || Number.isNaN(resultRecordedAt.getTime())) {
    errors.add("resultRecordedAt", "Reload the lab request and review the result again.");
  }
  errors.throwIfAny();
  return { reviewNote, resultRecordedAt };
};

module.exports = { readLabRequest, readProgressStep, readLabResult, readReviewNote };
