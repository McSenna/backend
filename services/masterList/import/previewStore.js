"use strict";

// Server-side home of an import between Upload and Save. Only the admin who
// uploaded the file can read, change, save or discard it.

const crypto = require("crypto");
const MasterImportPreview = require("../../../models/MasterImportPreview");
const AppError = require("../../../utils/AppError");
const { HTTP_STATUS, ERROR_CODES } = require("../../../utils/errorCodes");
const { IMPORT_CONFIG } = require("./config");
const { ImportFileError } = require("./parseFile");

// MongoDB stores at most 16 MB per document; the parsed sheets must fit with room to spare.
const MAX_STORED_BYTES = 12 * 1024 * 1024;

const expiryFromNow = () => new Date(Date.now() + IMPORT_CONFIG.previewTtlMinutes * 60 * 1000);

const previewGone = () =>
  new AppError("This import has expired. Choose the file again.", HTTP_STATUS.GONE, ERROR_CODES.IMPORT_PREVIEW_EXPIRED);

const createPreview = async ({ adminId, fileName, format, sheets }) => {
  if (Buffer.byteLength(JSON.stringify(sheets)) > MAX_STORED_BYTES) throw new ImportFileError("too_large");
  return MasterImportPreview.create({
    previewId: crypto.randomUUID(),
    adminId,
    fileName: String(fileName || "").slice(0, 255),
    format,
    sheets,
    expiresAt: expiryFromNow(),
  });
};

const isUuid = (value) => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/** The admin's own unexpired preview, or a 410 the app words as "choose the file again". */
const loadPreview = async (previewId, adminId, { withSheets = true } = {}) => {
  if (!isUuid(previewId)) throw previewGone();
  const query = MasterImportPreview.findOne({ previewId, adminId, expiresAt: { $gt: new Date() } });
  if (!withSheets) query.select("-sheets");
  const preview = await query.lean();
  if (!preview) throw previewGone();
  return preview;
};

/** Records what the admin is now reviewing and keeps the preview alive for another full period. */
const saveReview = async (previewId, { options, reviewedReady, reviewedPossible }) => {
  const updated = await MasterImportPreview.findOneAndUpdate(
    { previewId, status: "ready" },
    { $set: { options, reviewedReady, reviewedPossible, expiresAt: expiryFromNow() }, $inc: { version: 1 } },
    { returnDocument: "after", projection: { version: 1 } }
  ).lean();
  if (!updated) throw previewGone();
  return updated.version;
};

/** Ready -> saving, for exactly one request; a second click or a retry gets null. */
const claimForSaving = (previewId, adminId, version) =>
  MasterImportPreview.findOneAndUpdate(
    { previewId, adminId, version, status: "ready", expiresAt: { $gt: new Date() } },
    { $set: { status: "saving", progress: { done: 0, total: 0 } } },
    { returnDocument: "after" }
  ).lean();

const setProgress = (previewId, done, total) =>
  MasterImportPreview.updateOne({ previewId }, { $set: { progress: { done, total } } });

// After saving, the personal data goes; the result stays so a retried request gets the same answer.
const markSaved = (previewId, result) =>
  MasterImportPreview.updateOne({ previewId }, { $set: { status: "saved", result, sheets: [] } });

const releaseAfterFailure = (previewId) =>
  MasterImportPreview.updateOne({ previewId, status: "saving" }, { $set: { status: "ready", progress: { done: 0, total: 0 } } });

const discardPreview = (previewId, adminId) =>
  isUuid(previewId) ? MasterImportPreview.deleteOne({ previewId, adminId, status: { $ne: "saving" } }) : null;

module.exports = { createPreview, loadPreview, saveReview, claimForSaving, setProgress, markSaved, releaseAfterFailure, discardPreview, previewGone };
