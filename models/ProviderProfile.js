"use strict";

const mongoose = require("mongoose");
const { DISPLAY_TITLE_MAX } = require("../config/providerProfile");

/**
 * What a staff member who sees patients is listed as: title, specialty and the
 * services they take. One per account. An account without one reads as the
 * role's defaults (config/providerProfile.js), so existing staff need no migration.
 */
const ProviderProfileSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    displayTitle: { type: String, trim: true, default: "", maxlength: DISPLAY_TITLE_MAX },
    specialty: { type: String, default: null },
    services: { type: [String], default: [] },
    // Off hides the provider from the doctor-on-duty list; the account itself is untouched.
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ProviderProfile", ProviderProfileSchema, "provider_profiles");
