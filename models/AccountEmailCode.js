"use strict";

// A 6-digit code that proves a signed-in account can read its own email inbox.
// Only the code's hash is stored, and the row disappears when it expires.

const mongoose = require("mongoose");

const AccountEmailCodeSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    sentAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

AccountEmailCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("AccountEmailCode", AccountEmailCodeSchema, "account_email_codes");
