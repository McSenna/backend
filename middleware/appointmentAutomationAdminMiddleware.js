"use strict";

const { canManageResidentWebAccess, designatedAdminId } = require("../config/residentWebAccessAdmin");
const { logAccessDenied } = require("../services/bpFollowUp/audit");
const { forbidden } = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ERROR_CODES } = require("../utils/errorCodes");

// kape (2026-12-10): the appointment automation controller (BP follow-ups and the immunization
// schedule) belongs to the designated administrator alone, the same account that controls
// resident web access. No new role: other admins are refused here, reads included.
const canManageAppointmentAutomation = canManageResidentWebAccess;

/** Runs after auth and roleCheck(["admin"]); auth reloads the account, so nothing here comes from the client. */
const requireAppointmentAutomationAdmin = asyncHandler(async (req, _res, next) => {
  if (canManageAppointmentAutomation(req.user)) return next();
  await logAccessDenied({ req, reason: designatedAdminId() ? "not_designated" : "not_configured" });
  throw forbidden(
    "Only the designated administrator can open appointment automation.",
    ERROR_CODES.APPOINTMENT_AUTOMATION_ADMIN_REQUIRED,
  );
});

module.exports = { requireAppointmentAutomationAdmin, canManageAppointmentAutomation };
