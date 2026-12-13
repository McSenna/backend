"use strict";

// Blood pressure follow-up automation (kape, 2026-12-10). Administrative scheduling only:
// the thresholds are whatever the designated administrator enters. No clinical value is
// written here, and none is copied from the app's display ranges, which still await a
// physician's sign-off.
const { getServiceFields } = require("./medicalRecordFields");

const SERVICE = "bp_checking";
const SOURCE = "auto_bp_follow_up";
const SETTINGS_ID = "bp_follow_up";
const MEASURES = Object.freeze(["systolic", "diastolic"]);
const BANDS = Object.freeze(["low", "normal", "high"]);
const INTERVAL_DAYS = 7;
const LOOKBACK_LIMITS = Object.freeze({ min: 1, max: 3650 });
const HISTORY_LIMIT = 20;

/** The unit and the range a saved reading may hold, taken from the BP checking form itself. */
const measureLimits = () =>
  Object.fromEntries(
    MEASURES.map((key) => {
      const field = getServiceFields(SERVICE).find((entry) => entry.key === key);
      return [key, { unit: field.unit, min: field.min, max: field.max, label: field.label }];
    })
  );

// A classification of the latest reading.
const RESULTS = Object.freeze(["low", "normal", "high", "low_and_high", "unclassifiable"]);

// Where one patient's automation stands. "failed" is written by the runner after a rollback.
const STATES = Object.freeze([
  "scheduled",
  "covered",
  "has_open_appointment",
  "resident_cancelled",
  "no_open_slot",
  "no_account",
  "unclassifiable",
  "normal",
  "reading_too_old",
  "no_reading",
  "off",
  "failed",
]);

// Kept on the panel even when nothing is booked: someone may need to look.
const ATTENTION_STATES = Object.freeze(["has_open_appointment", "no_open_slot", "no_account", "unclassifiable", "failed", "resident_cancelled"]);

module.exports = {
  SERVICE,
  SOURCE,
  SETTINGS_ID,
  MEASURES,
  BANDS,
  INTERVAL_DAYS,
  LOOKBACK_LIMITS,
  HISTORY_LIMIT,
  RESULTS,
  STATES,
  ATTENTION_STATES,
  measureLimits,
};
