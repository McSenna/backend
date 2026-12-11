"use strict";

// A masterlist file import between Upload and Save. The parsed cells hold
// personal data (RA 10173), so they live here only until the preview expires,
// at most `previewTtlMinutes` after the last change, or until the import is
// saved, when they are removed and only the counts remain for a retried save.
// The uploaded file itself is never stored.

const mongoose = require("mongoose");

const MasterImportPreviewSchema = new mongoose.Schema(
  {
    previewId: { type: String, required: true, unique: true },
    adminId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
    fileName: { type: String, default: "", maxlength: 255 },
    format: { type: String, enum: ["csv", "excel", "pdf"], required: true },
    // [{ name, table }]: a table is rows of cells, each text or { date, text }.
    sheets: { type: mongoose.Schema.Types.Mixed, default: [] },
    // What the admin reviewed last: sheet, column answers and date order.
    options: {
      sheet: { type: String, default: null },
      overrides: { type: mongoose.Schema.Types.Mixed, default: {} },
      dateOrder: { type: String, default: "" },
    },
    // Bumped on every re-run, so a save always matches the review on screen.
    version: { type: Number, default: 0 },
    // Rows the admin saw as Ready and as possible matches, to spot new duplicates at save.
    reviewedReady: { type: [Number], default: [] },
    reviewedPossible: { type: [Number], default: [] },
    status: { type: String, enum: ["ready", "saving", "saved"], default: "ready" },
    progress: { done: { type: Number, default: 0 }, total: { type: Number, default: 0 } },
    result: { type: mongoose.Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, collection: "master_import_previews" }
);

// MongoDB deletes each preview once its expiry passes.
MasterImportPreviewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model("MasterImportPreview", MasterImportPreviewSchema);
