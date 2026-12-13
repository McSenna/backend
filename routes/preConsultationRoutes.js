"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const controller = require("../controllers/preConsultationController");

const router = express.Router();

const DOCTOR_ONLY = [auth, roleCheck(["doctor"])];

// Whether the form is still owed rides on GET /resident/dashboard.
router.put("/resident/pre-consultation", auth, roleCheck(["resident"]), controller.savePreConsultationForm);

// Reads are POSTs so a searched name and a form's id stay out of URLs and request logs.
router.post("/doctor/pre-consultations/search", ...DOCTOR_ONLY, controller.searchPreConsultationForms);
router.post("/doctor/pre-consultations/view", ...DOCTOR_ONLY, controller.viewPreConsultationForm);

module.exports = router;
