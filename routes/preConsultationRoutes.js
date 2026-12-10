"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { savePreConsultationForm } = require("../controllers/preConsultationController");

const router = express.Router();

// Whether the form is still owed rides on GET /resident/dashboard.
router.put("/resident/pre-consultation", auth, roleCheck(["resident"]), savePreConsultationForm);

module.exports = router;
