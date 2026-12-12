"use strict";

const mongoose = require("mongoose");
const { VALID_STATUSES } = require("./userStatus");
const { VERIFICATION_METHODS } = require("../../config/masterList");
const { PRE_CONSULTATION_STATUS } = require("../../config/preConsultation");

const accountFields = {
  // Null follows the global resident web access setting; allow or block wins over it.
  residentWebAccessOverride: { type: String, enum: ["allow", "block", null], default: null },
  // Replaced by residentWebAccessOverride; kept for one release so a rollback still works.
  residentWebAccessEnabled: { type: Boolean, default: false },
  webAccessRevision: { type: Number, default: 0 },
  // Signed into every session token. A password change bumps it, so tokens
  // issued before the change stop working everywhere at once.
  tokenVersion: { type: Number, default: 0 },
  immunizationRemindersEnabled: { type: Boolean, default: true },
  // Appointment text messages. On unless the resident (or an admin for them) turns it off;
  // accounts made before the switch existed lack the field and read as on.
  smsNotificationsEnabled: { type: Boolean, default: true },
  immunizationReminderFence: { type: Number, default: 0 },
  verified: {
    type: Boolean,
    default: false,
    index: true,
  },
  // When this account last proved it reads `emailVerifiedAddress` (a sign-up code
  // or the account email code). The proof only counts while that address is still
  // the account email, so an email edit drops it without anyone clearing it.
  emailVerifiedAt: { type: Date, default: null },
  emailVerifiedAddress: { type: String, default: "", lowercase: true, trim: true },

  status: {
    type: String,
    trim: true,
    lowercase: true,
    enum: {
      values: VALID_STATUSES,
      message: "Status must be active, inactive, pending, or suspended",
    },
    index: true,
  },
  role: {
    type: String,
    enum: {
      values: ["admin", "doctor", "midwife", "bhw", "resident"],
      message: "Role must be admin, doctor, midwife, bhw, or resident",
    },
    default: "resident",
    index: true,
  },

  lastLogin: {
    type: Date,
    default: null,
  },
  approved_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  approved_at: {
    type: Date,
    default: null,
  },
  rejected_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  rejected_at: {
    type: Date,
    default: null,
  },
  deactivated_by: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    default: null,
  },
  deactivated_at: {
    type: Date,
    default: null,
  },
  rejection_reason: {
    type: String,
    default: "",
    trim: true,
  },
  rejection_remarks: {
    type: String,
    default: "",
    trim: true,
  },

  // How a resident's registration was decided. `status`, `approved_*` and
  // `rejected_*` stay the source of truth for the decision itself; an empty
  // value means the account predates the master list check.
  verificationMethod: {
    type: String,
    enum: {
      values: ["", ...Object.values(VERIFICATION_METHODS)],
      message: "Verification method must be master_list or admin_review",
    },
    default: "",
  },
  // Whether the resident still owes the initial pre-consultation form. Only
  // sign-up writes "required" (config/preConsultation.js); the empty default
  // is what every older account reads as, so none of them is ever reminded.
  preConsultationStatus: {
    type: String,
    enum: Object.values(PRE_CONSULTATION_STATUS),
    default: PRE_CONSULTATION_STATUS.NOT_ASKED,
  },

  // The official master list record this account belongs to, set by the server
  // only. Linking never copies or changes the master record's details.
  masterResidentId: {
    type: String,
    trim: true,
    default: undefined,
  },
};

module.exports = { accountFields };
