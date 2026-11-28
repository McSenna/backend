"use strict";

const { canManageResidentWebAccess, designatedAdminId } = require("../config/residentWebAccessAdmin");
const { createSystemLog } = require("../services/systemLogService");
const { forbidden } = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ERROR_CODES } = require("../utils/errorCodes");

// kape (2026-11-28): only the designated admin, the same account that controls resident web
// access, changes the immunization day or the vaccine schedule. Other admins read them.
const canManageImmunizationSettings = canManageResidentWebAccess;

/** Runs after auth, which reloads the account from the database, so nothing here comes from the client. */
const requireImmunizationSettingsAdmin = asyncHandler(async (req, _res, next) => {
  if (canManageImmunizationSettings(req.user)) return next();
  await createSystemLog({
    req,
    action: "IMMUNIZATION_SETTINGS_DENIED",
    description: "Refused an immunization settings change from an account without the permission",
    resource: "ImmunizationSettings",
    success: false,
    metadata: { reason: designatedAdminId() ? "not_designated" : "not_configured" },
  });
  throw forbidden(
    "Only the designated administrator can change the immunization day or the vaccine schedule.",
    ERROR_CODES.IMMUNIZATION_SETTINGS_ADMIN_REQUIRED,
  );
});

module.exports = { requireImmunizationSettingsAdmin, canManageImmunizationSettings };
