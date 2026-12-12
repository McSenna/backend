"use strict";

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { canManageAppointmentAutomation } = require("../middleware/appointmentAutomationAdminMiddleware");
const { loadHealthSummary } = require("../services/adminDashboard/healthSummary");

// Its own request, so a slow or failed summary never holds up the rest of the admin dashboard.
const getAdminHealthSummary = asyncHandler(async (req, res) => {
  const summary = await loadHealthSummary({ canSeeRanges: canManageAppointmentAutomation(req.user) });
  return res.status(HTTP_STATUS.OK).json({ success: true, ...summary });
});

module.exports = { getAdminHealthSummary };
