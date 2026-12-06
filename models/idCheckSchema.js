"use strict";

// What the server found when it compared a resident's ID photos with the details
// they typed at sign-up. It says whether the details belong to the ID; it does
// not prove the ID is genuine. Embedded in ResidentVerification.

const mongoose = require("mongoose");

const IdCheckSchema = new mongoose.Schema(
  {
    status: { type: String, enum: ["verified", "partial", "failed", "unreadable"] },
    reviewRequested: { type: Boolean, default: false },
    duplicateIdNumber: { type: Boolean, default: false },
    readStatus: { type: String, enum: ["read", "unreadable", "unavailable", "skipped"] },
    quality: {
      front: { status: String, problems: [String] },
      back: { status: String, problems: [String] },
    },
    fields: [
      {
        _id: false,
        field: String,
        result: { type: String, enum: ["match", "uncertain", "mismatch", "missing", "skipped"] },
        idValue: String,
      },
    ],
    ocrConfidence: Number,
    engine: String,
    checkedAt: Date,
  },
  { _id: false }
);

module.exports = IdCheckSchema;
