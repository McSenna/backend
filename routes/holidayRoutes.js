"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { requireHolidayAdmin } = require("../middleware/holidayAdminMiddleware");
const holidayController = require("../controllers/holiday/holidayController");

const router = express.Router();

// Everyone signed in reads holidays: residents see them on the booking calendar, doctors on the
// mission calendar. Changing them belongs to the designated administrator alone (kape, 2026-12-11).
const designatedAdmin = [auth, roleCheck(["admin"]), requireHolidayAdmin];

router.get("/holidays", auth, holidayController.listHolidays);
router.post("/holidays", ...designatedAdmin, holidayController.createHoliday);
router.patch("/holidays/:id", ...designatedAdmin, holidayController.updateHoliday);
router.delete("/holidays/:id", ...designatedAdmin, holidayController.deleteHoliday);
router.post("/holidays/:id/restore", ...designatedAdmin, holidayController.restoreHoliday);

module.exports = router;
