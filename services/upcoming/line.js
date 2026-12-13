"use strict";

const { getCategory, getQueueRole } = require("../../config/consultationCategories");
const { badRequest, forbidden } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { parseServiceKey } = require("../appointment/bookingRequest");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");

/** The service a staff member asked to book, refused unless their own line runs it. */
const readOwnService = (user, consultationType) => {
  const categoryKey = parseServiceKey(consultationType);
  if (getCategory(categoryKey)?.residentBookable === false) {
    throw badRequest("Immunization visits come from the vaccine schedule and cannot be booked here.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (getQueueRole(categoryKey) !== normalizeRole(user)) {
    throw forbidden("You can only book appointments for your own service line.");
  }
  return categoryKey;
};

module.exports = { readOwnService };
