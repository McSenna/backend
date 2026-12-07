"use strict";

const { getCategory, getCategoryKeysForRole, getQueueRole } = require("../../config/consultationCategories");
const { forbidden } = require("../../utils/AppError");

// Staff decline, place and move only the visits of the services they run (the
// rule completing a visit already follows); admins act on every service.
const assertRunsService = (actor, serviceType) => {
  if (getCategoryKeysForRole(actor?.role).includes(serviceType)) return;
  const label = getCategory(serviceType)?.label ?? "This service";
  throw forbidden(`${label} appointments are handled by the ${getQueueRole(serviceType)}.`);
};

module.exports = { assertRunsService };
