"use strict";

// Sign-up ID check: one photo at a time, then a compare with the typed details.
// Public (no account exists yet), rate limited, and nothing is stored.

const asyncHandler = require("../../utils/asyncHandler");
const { badRequest } = require("../../utils/AppError");
const { HTTP_STATUS, ERROR_CODES } = require("../../utils/errorCodes");
const { checkPhoto } = require("../../services/idCheck/photoCheck");
const { compareWithToken } = require("../../services/idCheck/idCompare");
const { detailsFrom } = require("../../services/idCheck/idDetails");

const SIDES = ["front", "back"];

exports.checkIdPhoto = asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  // The resident agrees before the server reads their ID (RA 10173).
  if (body.consent !== true) {
    throw badRequest("Agree to the ID check before adding your ID.", ERROR_CODES.ID_CHECK_CONSENT_REQUIRED);
  }
  if (!SIDES.includes(body.side)) throw badRequest("Say which side of the ID this is.", ERROR_CODES.VALIDATION_ERROR);
  if (!body.image) throw badRequest("Add a photo of your ID.", ERROR_CODES.VALIDATION_ERROR);

  const result = await checkPhoto({ side: body.side, image: body.image });
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({
    success: true,
    side: result.side,
    quality: result.quality,
    read: result.read,
    token: result.token,
  });
});

exports.compareIdDetails = asyncHandler(async (req, res) => {
  const body = req.body ?? {};
  const result = compareWithToken(detailsFrom(body), body.frontToken);
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({ success: true, idCheck: result });
});
