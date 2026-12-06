"use strict";

// Admin-only maintenance of the Barangay Master List. Every handler works on
// master list records only; none of them touches a user account.

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { createSystemLog } = require("../services/systemLogService");
const {
  deleteMasterResident,
  listMasterResidents,
  getMasterResident,
  createMasterResident,
  updateMasterResident,
  setMasterResidentActive,
} = require("../services/masterList/masterResidentAdmin");
const { findSimilarResidents } = require("../services/masterList/similarResidents");
const { importMasterResidents } = require("../services/masterList/masterResidentImport");
const { previewImportFile } = require("../services/masterList/masterResidentFileImport");

const adminIdOf = (req) => req.user?.userId || req.user?._id;

// Audit entries name the record ID only, never the resident's personal details.
const logRecordAction = (req, action, description, metadata) =>
  createSystemLog({
    req,
    action,
    role: req.user?.role || "admin",
    description,
    resource: "MasterResident",
    resourceId: metadata.masterResidentId ?? "",
    metadata,
  });

exports.listMasterResidents = asyncHandler(async (req, res) => {
  const result = await listMasterResidents(req.query);
  // Rows hold dates of birth and civil status (RA 10173): never keep a copy in a shared browser's cache.
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({ success: true, ...result });
});

exports.getMasterResident = asyncHandler(async (req, res) => {
  const record = await getMasterResident(req.params.id);
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({ success: true, record });
});

// POST, not GET: the names travel in the body so they never reach a URL or an access log.
exports.findSimilarMasterResidents = asyncHandler(async (req, res) => {
  const { lastName, firstName, dateOfBirth } = req.body ?? {};
  const result = await findSimilarResidents({ lastName, firstName, dateOfBirth });
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({ success: true, ...result });
});

exports.createMasterResident = asyncHandler(async (req, res) => {
  const allowDuplicate = req.body?.allowDuplicate === true;
  const record = await createMasterResident(req.body ?? {}, adminIdOf(req), { checkSimilar: !allowDuplicate });
  await logRecordAction(req, "MASTER_RESIDENT_CREATED", `Admin added master list record ${record.masterResidentId}`, {
    masterResidentId: record.masterResidentId,
    ...(allowDuplicate ? { confirmedDespiteSimilar: true } : {}),
  });
  return res
    .status(HTTP_STATUS.CREATED)
    .json({ success: true, message: "Master list record added.", record });
});

exports.updateMasterResident = asyncHandler(async (req, res) => {
  const { record, changedFields } = await updateMasterResident(req.params.id, req.body ?? {}, adminIdOf(req));
  if (changedFields.length > 0) {
    await logRecordAction(req, "MASTER_RESIDENT_UPDATED", `Admin edited master list record ${record.masterResidentId}`, {
      masterResidentId: record.masterResidentId,
      fields: changedFields,
    });
  }
  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: changedFields.length > 0 ? "Master list record updated." : "No changes to save.",
    record,
  });
});

exports.setMasterResidentStatus = asyncHandler(async (req, res) => {
  const { record, changed } = await setMasterResidentActive(req.params.id, req.body?.active, adminIdOf(req));
  if (changed) {
    const action = record.isActive ? "MASTER_RESIDENT_REACTIVATED" : "MASTER_RESIDENT_DEACTIVATED";
    const verb = record.isActive ? "reactivated" : "deactivated";
    await logRecordAction(req, action, `Admin ${verb} master list record ${record.masterResidentId}`, {
      masterResidentId: record.masterResidentId,
    });
  }
  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: record.isActive ? "Master list record is active." : "Master list record deactivated.",
    record,
  });
});

exports.importMasterResidents = asyncHandler(async (req, res) => {
  const { imported } = await importMasterResidents(req.body?.records, adminIdOf(req));
  await logRecordAction(req, "MASTER_RESIDENTS_IMPORTED", `Admin imported ${imported} master list records`, {
    count: imported,
  });
  return res
    .status(HTTP_STATUS.CREATED)
    .json({ success: true, message: `${imported} master list records imported.`, imported });
});

exports.previewImportFile = asyncHandler(async (req, res) => {
  let mapping;
  if (typeof req.body?.mapping === "string") {
    try { mapping = JSON.parse(req.body.mapping); } catch (_) { mapping = undefined; }
  }

  const result = await previewImportFile(req.file, mapping);
  return res.status(HTTP_STATUS.OK).json({ success: true, ...result });
});

exports.deleteMasterResident = asyncHandler(async (req, res) => {
  const { masterResidentId, changed } = await deleteMasterResident(req.params.id, adminIdOf(req));
  if (changed) {
    await logRecordAction(req, "MASTER_RESIDENT_DELETED", `Admin soft-deleted master list record ${masterResidentId}`, {
      masterResidentId,
      policy: "soft_delete",
    });
  }
  return res.status(HTTP_STATUS.OK).json({ success: true, message: "Master list record deleted." });
});
