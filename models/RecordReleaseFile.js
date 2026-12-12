"use strict";

// The prepared PDF for one approved request, encrypted with AES-256-GCM
// (services/recordRequest/releaseFile.js). It is deleted as soon as the email is
// accepted, when the request is cancelled, revoked or expires, and by the TTL
// index below as a backstop. Render's disk does not survive a deploy, so the
// file lives here rather than on disk.

const mongoose = require("mongoose");

const RecordReleaseFileSchema = new mongoose.Schema(
  {
    request: { type: mongoose.Schema.Types.ObjectId, ref: "RecordRequest", required: true, unique: true },
    iv: { type: Buffer, required: true },
    authTag: { type: Buffer, required: true },
    ciphertext: { type: Buffer, required: true },
    byteLength: { type: Number, required: true },
    recordCount: { type: Number, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

RecordReleaseFileSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("RecordReleaseFile", RecordReleaseFileSchema, "record_release_files");
