"use strict";

// Pure checks for the threshold set the designated administrator saves. A set is usable only
// when every reading inside it falls in exactly one band: per measure, low, normal and high
// are each a whole-number range, and each band starts one above where the one below ends.
// Anything else (a gap, an overlap, a missing number) is refused with the reason.
const { BANDS, LOOKBACK_LIMITS, MEASURES, measureLimits } = require("../../config/bpFollowUp");

const BAND_LABEL = Object.freeze({ low: "Low", normal: "Normal", high: "High" });
const ENDS = Object.freeze(["min", "max"]);

const isWholeNumber = (value) => Number.isInteger(value);

const readNumber = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** The thresholds as the client sent them, every unknown key dropped; missing numbers become null. */
const readThresholds = (raw) =>
  Object.fromEntries(
    MEASURES.map((measure) => [
      measure,
      Object.fromEntries(
        BANDS.map((band) => [band, Object.fromEntries(ENDS.map((end) => [end, readNumber(raw?.[measure]?.[band]?.[end])]))])
      ),
    ])
  );

const checkValues = (measure, ranges, limits, errors) => {
  const { unit, min, max, label } = limits;
  for (const band of BANDS) {
    for (const end of ENDS) {
      const value = ranges[band][end];
      const field = `${measure}.${band}.${end}`;
      const name = `${label} ${BAND_LABEL[band].toLowerCase()} ${end === "min" ? "minimum" : "maximum"}`;
      if (value === null) errors.push({ field, message: `Enter the ${name}.` });
      else if (!isWholeNumber(value)) errors.push({ field, message: `The ${name} must be a whole number of ${unit}.` });
      else if (value < min || value > max) errors.push({ field, message: `The ${name} must be between ${min} and ${max} ${unit}, the range the BP form accepts.` });
    }
  }
};

const checkOrder = (measure, ranges, limits, errors) => {
  const { unit, label } = limits;
  for (const band of BANDS) {
    const { min, max } = ranges[band];
    if (min > max) errors.push({ field: `${measure}.${band}.max`, message: `${label} ${BAND_LABEL[band].toLowerCase()}: the maximum (${max}) is below the minimum (${min}).` });
  }
  for (const [lower, upper] of [["low", "normal"], ["normal", "high"]]) {
    const end = ranges[lower].max;
    const start = ranges[upper].min;
    if (start === end + 1) continue;
    const field = `${measure}.${upper}.min`;
    const where = `${label}: ${BAND_LABEL[lower].toLowerCase()} ends at ${end} ${unit} and ${BAND_LABEL[upper].toLowerCase()} starts at ${start} ${unit}`;
    if (start <= end) errors.push({ field, message: `${where}, so the ranges overlap. Start ${BAND_LABEL[upper].toLowerCase()} at ${end + 1}.` });
    else errors.push({ field, message: `${where}, so readings from ${end + 1} to ${start - 1} would have no range. Start ${BAND_LABEL[upper].toLowerCase()} at ${end + 1}.` });
  }
};

/** Every problem with a threshold set, as { field, message }; empty when it is usable. */
const thresholdErrors = (thresholds) => {
  const limits = measureLimits();
  const errors = [];
  for (const measure of MEASURES) {
    const before = errors.length;
    checkValues(measure, thresholds[measure], limits[measure], errors);
    // Order only means something once every number of the measure is present and whole.
    if (errors.length === before) checkOrder(measure, thresholds[measure], limits[measure], errors);
  }
  return errors;
};

const lookbackError = (value) => {
  const { min, max } = LOOKBACK_LIMITS;
  if (!isWholeNumber(value) || value < min || value > max) {
    return { field: "lookbackDays", message: `Enter how many days a reading counts for, a whole number from ${min} to ${max}.` };
  }
  return null;
};

/** Reads and checks a settings save. Returns { value, errors }; `value` is only safe when `errors` is empty. */
const readSettingsInput = (body) => {
  const errors = [];
  if (typeof body?.enabled !== "boolean") errors.push({ field: "enabled", message: "Choose whether follow-up automation is on or off." });
  const thresholds = readThresholds(body?.thresholds);
  errors.push(...thresholdErrors(thresholds));
  const lookbackDays = body?.lookbackDays;
  const lookback = lookbackError(lookbackDays);
  if (lookback) errors.push(lookback);
  return { value: { enabled: body?.enabled === true, thresholds, lookbackDays }, errors };
};

module.exports = { readThresholds, thresholdErrors, readSettingsInput };
