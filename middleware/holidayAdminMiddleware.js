"use strict";

const { canManageResidentWebAccess, designatedAdminId } = require("../config/residentWebAccessAdmin");
const { createSystemLog } = require("../services/systemLogService");
const { forbidden } = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ERROR_CODES } = require("../utils/errorCodes");

// kape (2026-12-11): holidays moved out of the doctor's Mission tools into the admin
// appointment automation controller. Only the designated administrator, the same account that
// controls resident web access, adds, edits, hides or restores them. Doctors and other admins read.
const canManageHolidays = canManageResidentWebAccess;

/** Runs after auth and roleCheck(["admin"]); auth reloads the account, so nothing here comes from the client. */
const requireHolidayAdmin = asyncHandler(async (req, _res, next) => {
  if (canManageHolidays(req.user)) return next();
  await createSystemLog({
    req,
    action: "HOLIDAY_ADMIN_DENIED",
    description: "Refused a holiday change from an account without the permission",
    resource: "Holiday",
    success: false,
    metadata: { reason: designatedAdminId() ? "not_designated" : "not_configured" },
  });
  throw forbidden("Only the designated administrator can manage holidays.", ERROR_CODES.HOLIDAY_ADMIN_REQUIRED);
});

module.exports = { requireHolidayAdmin, canManageHolidays };
