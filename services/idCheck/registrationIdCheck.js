"use strict";

// The ID check at Create account. The server decides from the photos it was
// sent: a sealed result is reused only when it belongs to these exact photos,
// otherwise the photo is checked again here. What the app claims is never trusted.

const { AppError, badRequest } = require("../../utils/AppError");
const { HTTP_STATUS, ERROR_CODES } = require("../../utils/errorCodes");
const { decodeIdDocument } = require("../storage/base64Document");
const { checkPhoto } = require("./photoCheck");
const { open, photoHash } = require("./checkToken");
const { isReadableGrade } = require("./imageQuality");
const { idDetailsFromRead, detailsFrom } = require("./idDetails");
const { matchRead, publicFields } = require("./idCompare");
const { hashIdNumber, lastFour } = require("./idNumberHash");
const { SUPPORTED_ID_TYPES } = require("../../config/idVerification");

const FIELD_FOR_SIDE = { front: "idDocument", back: "idDocumentBack" };

/** The sealed result for this side when it was made for exactly this photo. */
const trustedResult = (token, side, input) => {
  const payload = open(token);
  if (!payload || payload.side !== side) return null;
  try {
    return payload.sha === photoHash(decodeIdDocument(input).buffer) ? payload : null;
  } catch {
    return null;
  }
};

const sideResult = async (side, input, token) => {
  const trusted = trustedResult(token, side, input);
  if (trusted) return { quality: trusted.quality, read: trusted.read };
  const fresh = await checkPhoto({ side, image: input });
  const payload = fresh.token ? open(fresh.token) : null;
  return { quality: fresh.quality, read: payload?.read ?? null };
};

const refuseQuality = (side, quality) =>
  badRequest("Retake the photo of your ID.", ERROR_CODES.ID_PHOTO_QUALITY, {
    side,
    problems: quality.problems,
    fieldErrors: { [FIELD_FOR_SIDE[side]]: "Retake this photo." },
  });

/**
 * Runs the check for a registration body. Throws 400 ID_PHOTO_QUALITY for a
 * photo to retake, and 409 ID_MISMATCH when the details do not fully match the
 * ID and the resident has not asked for review. Returns the record to store.
 */
const verifyRegistrationId = async (body) => {
  const tokens = body?.idCheck ?? {};
  const front = await sideResult("front", body.idDocument, tokens.front);
  if (!isReadableGrade(front.quality.status)) throw refuseQuality("front", front.quality);
  const back = await sideResult("back", body.idDocumentBack, tokens.back);
  if (!isReadableGrade(back.quality.status)) throw refuseQuality("back", back.quality);

  // The type and number come from the server's own read of the front, never from the body.
  const idDetails = idDetailsFromRead(front.read);
  const match = matchRead(detailsFrom(body), front.read);
  const reviewRequested = body?.idReviewRequested === true;
  if (match.status !== "verified" && !reviewRequested) {
    throw new AppError("Your details do not match your ID yet.", HTTP_STATUS.CONFLICT, ERROR_CODES.ID_MISMATCH, {
      idCheck: { status: match.status, fields: publicFields(match.fields) },
    });
  }

  return {
    idType: idDetails.idType,
    idTypeName: SUPPORTED_ID_TYPES.find((type) => type.id === idDetails.idType)?.label ?? "",
    idNumberHash: idDetails.idNumber ? hashIdNumber(idDetails.idType, idDetails.idNumber) : "",
    idNumberLast4: idDetails.idNumber ? lastFour(idDetails.idNumber) : "",
    idCheck: {
      status: match.status,
      reviewRequested: reviewRequested && match.status !== "verified",
      quality: { front: front.quality, back: back.quality },
      readStatus: front.read?.status ?? "unavailable",
      fields: publicFields(match.fields),
      ocrConfidence: front.read?.extraction?.confidence ?? null,
      engine: "tesseract",
      checkedAt: new Date(),
    },
  };
};

module.exports = { verifyRegistrationId };
