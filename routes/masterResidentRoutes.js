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
  importMasterResidents,
  previewImportFile,
} = require("../controllers/masterResidentController");

const router = express.Router();
const adminOnly = [auth, roleCheck(["admin"])];

const residentImportUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

router.get("/admin/master-residents", ...adminOnly, listMasterResidents);
router.post("/admin/master-residents", ...adminOnly, createMasterResident);
router.post("/admin/master-residents/import", ...adminOnly, importMasterResidents);
router.post("/admin/master-residents/duplicates", ...adminOnly, findSimilarMasterResidents);
router.get("/admin/master-residents/:id", ...adminOnly, getMasterResident);
router.patch("/admin/master-residents/:id", ...adminOnly, updateMasterResident);
router.patch("/admin/master-residents/:id/status", ...adminOnly, setMasterResidentStatus);
router.post("/admin/master-residents/import/preview", ...adminOnly, residentImportUpload.single("file"), previewImportFile);

router.delete("/admin/master-residents/:id", ...adminOnly, deleteMasterResident);

module.exports = router;
