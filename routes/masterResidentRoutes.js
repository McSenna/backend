"use strict";

// Barangay Master List endpoints. Admin-only and separate from every
// user-account route; residents and other staff get 403.

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const multer = require("multer");
const {
  deleteMasterResident,
  listMasterResidents,
  getMasterResident,
  createMasterResident,
  findSimilarMasterResidents,
  updateMasterResident,
  setMasterResidentStatus,
} = require("../controllers/masterResidentController");
const {
  previewImportFile,
  reviewImportPreview,
  importPreviewStatus,
  discardImportPreview,
  commitImportPreview,
} = require("../controllers/masterResidentImportController");
const { IMPORT_CONFIG } = require("../services/masterList/import/config");
const { invalidFile } = require("../services/masterList/import/reviewShape");

const router = express.Router();
const adminOnly = [auth, roleCheck(["admin"])];

// The file stays in memory and is never written to disk.
const residentImportUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: IMPORT_CONFIG.maxBytes, files: 1 } });
const uploadImportFile = (req, res, next) =>
  residentImportUpload.single("file")(req, res, (error) => {
    if (!error) return next();
    return next(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? invalidFile("too_large") : invalidFile("unreadable_file"));
  });

router.get("/admin/master-residents", ...adminOnly, listMasterResidents);
router.post("/admin/master-residents", ...adminOnly, createMasterResident);
router.post("/admin/master-residents/duplicates", ...adminOnly, findSimilarMasterResidents);
router.get("/admin/master-residents/:id", ...adminOnly, getMasterResident);
router.patch("/admin/master-residents/:id", ...adminOnly, updateMasterResident);
router.patch("/admin/master-residents/:id/status", ...adminOnly, setMasterResidentStatus);
router.post("/admin/master-residents/import/preview", ...adminOnly, uploadImportFile, previewImportFile);
router.post("/admin/master-residents/import/:previewId/review", ...adminOnly, reviewImportPreview);
router.get("/admin/master-residents/import/:previewId/status", ...adminOnly, importPreviewStatus);
router.post("/admin/master-residents/import/:previewId/commit", ...adminOnly, commitImportPreview);
router.delete("/admin/master-residents/import/:previewId", ...adminOnly, discardImportPreview);

router.delete("/admin/master-residents/:id", ...adminOnly, deleteMasterResident);

module.exports = router;
