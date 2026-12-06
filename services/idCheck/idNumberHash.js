"use strict";

// ID numbers are never stored in full: only a keyed hash (to spot one ID used
// for two accounts) and the last four characters (for an admin to compare).

const crypto = require("crypto");
const { idNumberKey } = require("./idCheckKeys");
const { compactAlnum, asDigits } = require("./textNormalize");

/** The form of a number that is hashed: letters and digits, OCR look-alikes folded. */
const canonicalIdNumber = (idType, idNumber) => `${idType}:${asDigits(compactAlnum(idNumber))}`;

const hashIdNumber = (idType, idNumber) =>
  crypto.createHmac("sha256", idNumberKey()).update(canonicalIdNumber(idType, idNumber)).digest("hex");

const lastFour = (idNumber) => compactAlnum(idNumber).slice(-4);

module.exports = { hashIdNumber, lastFour };
