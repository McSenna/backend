"use strict";

const mongoose = require("mongoose");
const { ABSENCE_REASONS } = require("../config/providerProfile");

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

// Days a doctor, midwife or BHW is away. Asia/Manila day keys, inclusive at both
// ends, like holidays. It only warns the people planning missions: booking,
// slots and queues do not read it. The reason is a category, never free text.
const ProviderAbsenceSchema = new mongoose.Schema(
  {
    provider: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    startDate: { type: String, required: true, match: DAY_KEY },
    endDate: { type: String, required: true, match: DAY_KEY },
    reason: { type: String, required: true, enum: ABSENCE_REASONS },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

// "Who is away on this day" reads startDate <= day and endDate >= day.
ProviderAbsenceSchema.index({ startDate: 1, endDate: 1 });

module.exports = mongoose.model("ProviderAbsence", ProviderAbsenceSchema, "provider_absences");
