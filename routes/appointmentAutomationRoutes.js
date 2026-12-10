"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { requireAppointmentAutomationAdmin } = require("../middleware/appointmentAutomationAdminMiddleware");
const asyncHandler = require("../utils/asyncHandler");
const { settingsView, saveSettings } = require("../services/bpFollowUp/settingsService");
const { listPatients } = require("../services/bpFollowUp/statusView");

const router = express.Router();
const BASE = "/admin/appointment-automation/bp-follow-up";
// Every route, reads included: the panel shows classifications of patients' readings.
const designatedAdmin = [auth, roleCheck(["admin"]), requireAppointmentAutomationAdmin];

router.get(BASE, ...designatedAdmin, asyncHandler(async (_req, res) => res.json({ settings: await settingsView() })));
router.put(BASE, ...designatedAdmin, asyncHandler(async (req, res) => res.json({ settings: await saveSettings({ req, body: req.body }) })));
router.get(`${BASE}/patients`, ...designatedAdmin, asyncHandler(async (req, res) => res.json(await listPatients(req.query))));

module.exports = router;
