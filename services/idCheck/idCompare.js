"use strict";

// Compares typed details with a front photo's sealed read. Used by the app
// before submitting (to show what matches) and by register (to decide).

const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { open } = require("./checkToken");
const { matchIdentity } = require("./identityMatcher");

// The ID number is compared but never sent back, only whether it matched.
const HIDDEN_VALUES = new Set(["idNumber"]);

const publicFields = (fields) =>
  fields.map(({ field, result, idValue }) => ({
    field,
    result,
    ...(idValue !== undefined && !HIDDEN_VALUES.has(field) ? { idValue } : {}),
  }));

/** The front photo's sealed check, or a 400 telling the app to check the photo again. */
const openFrontToken = (token) => {
  const payload = open(token);
  if (!payload || payload.side !== "front") {
    throw badRequest("Your ID check has expired. Add the front of your ID again.", ERROR_CODES.ID_CHECK_EXPIRED, {
      fieldErrors: { idDocument: "Add the front of your ID again." },
    });
  }
  return payload;
};

/** The match for a front photo's read. A photo that could not be read is "unreadable". */
const matchRead = (details, read) => {
  if (!read || read.status !== "read" || !read.extraction) return { status: "unreadable", fields: [] };
  return matchIdentity(details, read.extraction);
};

const compareWithToken = (details, token) => {
  const payload = openFrontToken(token);
  const match = matchRead(details, payload.read);
  return { status: match.status, fields: publicFields(match.fields) };
};

module.exports = { compareWithToken, matchRead, openFrontToken, publicFields };
