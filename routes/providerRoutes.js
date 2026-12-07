"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { adminWriteLimiter } = require("../middleware/adminRateLimiter");
const { MISSION_MANAGER_ROLES } = require("../config/consultationCategories");
const {
  createStaff,
  listProviders,
  updateProviderProfile,
  listDoctorsOnDutyOptions,
  listAbsences,
  addAbsence,
  removeAbsence,
} = require("../controllers/provider/providerController");

const router = express.Router();

router.post("/admin/staff", auth, roleCheck(["admin"]), adminWriteLimiter, createStaff);
router.get("/admin/providers", auth, roleCheck(["admin"]), listProviders);
router.patch("/admin/providers/:userId", auth, roleCheck(["admin"]), adminWriteLimiter, updateProviderProfile);
router.get("/admin/providers/:userId/absences", auth, roleCheck(["admin"]), listAbsences);
router.post("/admin/providers/:userId/absences", auth, roleCheck(["admin"]), adminWriteLimiter, addAbsence);
router.delete("/admin/providers/:userId/absences/:absenceId", auth, roleCheck(["admin"]), adminWriteLimiter, removeAbsence);
// The doctors a mission can name as on duty: the people who plan missions pick from it.
router.get("/mission-doctors", auth, roleCheck([...MISSION_MANAGER_ROLES]), listDoctorsOnDutyOptions);

module.exports = router;
