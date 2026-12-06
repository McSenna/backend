"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const holidayController = require("../controllers/holiday/holidayController");
const { HOLIDAY_MANAGERS } = require("../services/holiday/holidayService");

const router = express.Router();

// Everyone signed in reads holidays: residents see them on the booking calendar.
// Changing them follows the mission schedule permission (appointmentRoutes MISSION_MANAGE).
const HOLIDAY_MANAGE = HOLIDAY_MANAGERS;

router.get("/holidays", auth, holidayController.listHolidays);
router.post("/holidays", auth, roleCheck(HOLIDAY_MANAGE), holidayController.createHoliday);
router.patch("/holidays/:id", auth, roleCheck(HOLIDAY_MANAGE), holidayController.updateHoliday);
router.delete("/holidays/:id", auth, roleCheck(HOLIDAY_MANAGE), holidayController.deleteHoliday);
router.post("/holidays/:id/restore", auth, roleCheck(HOLIDAY_MANAGE), holidayController.restoreHoliday);

module.exports = router;
