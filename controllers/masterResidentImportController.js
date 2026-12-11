"use strict";

// Masterlist file import endpoints: upload, review again, progress, discard
// and save. Admin-only (see routes/masterResidentRoutes.js).

const zlib = require("zlib");
const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { createSystemLog } = require("../services/systemLogService");
const { commitImport } = require("../services/masterList/masterResidentImport");
const { createImportPreview, updateImportPreview, importStatus, discardImport } = require("../services/masterList/masterResidentFileImport");
const { asFileError } = require("../services/masterList/import/reviewShape");

const adminIdOf = (req) => req.user?.userId || req.user?._id;

// Import responses carry names and birth dates (RA 10173): never cache them.
// A 7,000-row review is about 3.5 MB of JSON and 150 KB gzipped, so it is
// compressed here with Node's own zlib when the client accepts it.
const GZIP_FROM_BYTES = 32 * 1024;
const sendImport = (req, res, status, body) => {
  res.set("Cache-Control", "no-store");
  const json = JSON.stringify({ success: true, ...body });
  if (json.length < GZIP_FROM_BYTES || !/\bgzip\b/.test(String(req.headers["accept-encoding"] || ""))) {
    return res.status(status).type("application/json").send(json);
  }
  res.set({ "Content-Encoding": "gzip", Vary: "Accept-Encoding" });
  return res.status(status).type("application/json").send(zlib.gzipSync(json));
};

exports.previewImportFile = asyncHandler(async (req, res) => {
  try {
    return sendImport(req, res, HTTP_STATUS.CREATED, await createImportPreview(req.file, adminIdOf(req)));
  } catch (error) {
    throw asFileError(error);
  }
});

exports.reviewImportPreview = asyncHandler(async (req, res) => {
  try {
    return sendImport(req, res, HTTP_STATUS.OK, await updateImportPreview(req.params.previewId, adminIdOf(req), req.body ?? {}));
  } catch (error) {
    throw asFileError(error);
  }
});

exports.importPreviewStatus = asyncHandler(async (req, res) =>
  sendImport(req, res, HTTP_STATUS.OK, await importStatus(req.params.previewId, adminIdOf(req))));

exports.discardImportPreview = asyncHandler(async (req, res) => {
  await discardImport(req.params.previewId, adminIdOf(req));
  return sendImport(req, res, HTTP_STATUS.OK, {});
});

// One audit entry per saved import: counts and IDs only, never names, birth
// dates, row contents or the file name (which can itself name a family).
const auditImport = (req, result) =>
  createSystemLog({
    req,
    action: "MASTER_RESIDENTS_IMPORTED",
    role: req.user?.role || "admin",
    description: `Admin imported ${result.added} master list records (batch ${result.batchId})`,
    resource: "MasterResident",
    resourceId: result.batchId,
    metadata: {
      batchId: result.batchId,
      count: result.added,
      rows: result.total,
      notAdded: result.notAdded,
      duplicates: result.counts.duplicate,
      possibleMatches: result.counts.possible,
      notEligible: result.counts.notEligible,
      foundWhileSaving: result.newlyFound.length,
      addedAnyway: result.addedAnyway,
    },
  });

exports.commitImportPreview = asyncHandler(async (req, res) => {
  const result = await commitImport({
    previewId: req.params.previewId,
    adminId: adminIdOf(req),
    version: Number(req.body?.version),
    decisions: req.body?.decisions,
  });
  if (!result.replayed) await auditImport(req, result);
  return sendImport(req, res, result.replayed ? HTTP_STATUS.OK : HTTP_STATUS.CREATED, result);
});
