"use strict";
const mongoose = require("mongoose");
const { LOOKBACK_LIMITS, SETTINGS_ID } = require("../config/bpFollowUp");

// One record for the whole health center. No record means the automation was never set up:
// it is off and has no thresholds. Values are only ever the designated administrator's.
const range = new mongoose.Schema({ min: { type: Number, required: true }, max: { type: Number, required: true } }, { _id: false });
const measure = new mongoose.Schema(
  { low: { type: range, required: true }, normal: { type: range, required: true }, high: { type: range, required: true } },
  { _id: false }
);

const schema = new mongoose.Schema(
  {
    _id: { type: String, default: SETTINGS_ID },
    enabled: { type: Boolean, required: true, default: false },
    thresholds: {
      type: new mongoose.Schema({ systolic: { type: measure, required: true }, diastolic: { type: measure, required: true } }, { _id: false }),
      required: true,
    },
    lookbackDays: { type: Number, required: true, min: LOOKBACK_LIMITS.min, max: LOOKBACK_LIMITS.max },
    revision: { type: Number, required: true, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("BpFollowUpSettings", schema, "bp_follow_up_settings");
