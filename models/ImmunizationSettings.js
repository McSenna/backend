"use strict";
const mongoose = require("mongoose");
const { ALLOWED_IMMUNIZATION_WEEKDAYS, DEFAULT_IMMUNIZATION_WEEKDAY } = require("../config/immunizationDay");

// One record for the whole health center. No record means the default day (Thursday).
const schema = new mongoose.Schema(
  {
    _id: { type: String, default: "immunization" },
    weekday: { type: Number, required: true, enum: ALLOWED_IMMUNIZATION_WEEKDAYS, default: DEFAULT_IMMUNIZATION_WEEKDAY },
    revision: { type: Number, required: true, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model("ImmunizationSettings", schema);
