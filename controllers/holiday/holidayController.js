"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { HTTP_STATUS } = require("../../utils/errorCodes");
const holidays = require("../../services/holiday/holidayService");
const { canManageHolidays } = require("../../middleware/holidayAdminMiddleware");

exports.listHolidays = asyncHandler(async (req, res) => {
  // Hidden national days are listed only for the account that can show them again.
  const includeHidden = canManageHolidays(req.user);
  res.json({ success: true, holidays: await holidays.listHolidays({ from: req.query.from ?? null, includeHidden }) });
});

exports.createHoliday = asyncHandler(async (req, res) => {
  const result = await holidays.createHoliday({ req, payload: req.body });
  res.status(HTTP_STATUS.CREATED).json({ success: true, message: "Holiday added.", ...result });
});

exports.updateHoliday = asyncHandler(async (req, res) => {
  const result = await holidays.updateHoliday({ req, id: req.params.id, payload: req.body });
  res.json({ success: true, message: "Holiday updated.", ...result });
});

exports.deleteHoliday = asyncHandler(async (req, res) => {
  const result = await holidays.deleteHoliday({ req, id: req.params.id });
  res.json({ success: true, message: result.hidden ? "National holiday hidden." : "Holiday removed.", ...result });
});

exports.restoreHoliday = asyncHandler(async (req, res) => {
  const result = await holidays.restoreHoliday({ req, id: req.params.id });
  res.json({ success: true, message: "National holiday shown again.", ...result });
});
