"use strict";

// Pure: is a saved BP record usable, and where does its reading fall in the saved thresholds.
// A record that fails here never books anything.
const { MEASURES, measureLimits } = require("../../config/bpFollowUp");

const isNumber = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * The two numbers of a record, or why they cannot be used. Units are not stored per record:
 * the BP form takes mmHg only, so a reading outside that form's range is treated as malformed.
 */
const readingOf = (record) => {
  const details = record?.serviceDetails;
  if (!details || typeof details !== "object") return { ok: false, reason: "missing" };
  const limits = measureLimits();
  const values = {};
  for (const measure of MEASURES) {
    const value = details[measure];
    if (value === undefined || value === null || value === "") return { ok: false, reason: "missing" };
    if (!isNumber(value)) return { ok: false, reason: "malformed" };
    if (value < limits[measure].min || value > limits[measure].max) return { ok: false, reason: "out_of_limits" };
    values[measure] = value;
  }
  // The record form refuses this since 2026-12-10; older records may still hold it.
  if (values.systolic <= values.diastolic) return { ok: false, reason: "order" };
  return { ok: true, ...values };
};

/**
 * Bands are read as starts: low from low.min, normal from normal.min, high from high.min to
 * high.max. With whole-number bands that start one above the previous end, a reading such as
 * 89.5 still lands in exactly one band. Outside low.min..high.max there is no band.
 */
const bandOf = (value, ranges) => {
  if (value < ranges.low.min || value > ranges.high.max) return null;
  if (value < ranges.normal.min) return "low";
  if (value < ranges.high.min) return "normal";
  return "high";
};

/** Normal only when both numbers are normal; any number without a band makes the reading unclassifiable. */
const classifyReading = (reading, thresholds) => {
  const bands = Object.fromEntries(MEASURES.map((measure) => [measure, bandOf(reading[measure], thresholds[measure])]));
  const values = Object.values(bands);
  if (values.includes(null)) return { result: "unclassifiable", bands };
  const low = values.includes("low");
  const high = values.includes("high");
  if (low && high) return { result: "low_and_high", bands };
  if (high) return { result: "high", bands };
  if (low) return { result: "low", bands };
  return { result: "normal", bands };
};

const needsFollowUp = (result) => result === "low" || result === "high" || result === "low_and_high";

module.exports = { readingOf, bandOf, classifyReading, needsFollowUp };
