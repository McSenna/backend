"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { adminExportLimiter } = require("../middleware/adminRateLimiter");
const {
  getAppointmentHistory,
  exportAppointmentHistory,
  getPatientSummary,
} = require("../controllers/report/appointmentHistoryController");

const router = express.Router();

// Admin only, the same guard as the admin dashboard: the history names every patient and the staff who saw them.
const adminOnly = [auth, roleCheck(["admin"])];

router.get("/admin/reports/appointment-history/export", ...adminOnly, adminExportLimiter, exportAppointmentHistory);
router.get("/admin/reports/appointment-history", ...adminOnly, getAppointmentHistory);
// Findings and remarks come from medical records, which admins already read for every service.
router.get("/admin/reports/patient-summary", ...adminOnly, getPatientSummary);

module.exports = router;
