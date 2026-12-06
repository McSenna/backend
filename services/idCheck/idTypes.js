"use strict";

// What each accepted ID prints, for telling the ID type apart and for finding
// its number in OCR text. Ids match SUPPORTED_ID_TYPES in config/idVerification.js.
// Pure: no I/O.

const { normalizeText } = require("./textNormalize");

// Phrases printed on the card, after normalizeText. The first type with a hit wins,
// so the more specific cards come first.
const ID_TYPE_MARKERS = [
  { id: "philsys", phrases: ["PHILIPPINE IDENTIFICATION CARD", "PAMBANSANG PAGKAKAKILANLAN", "PHILSYS", "PHILIPPINE IDENTIFICATION SYSTEM"] },
  { id: "drivers_license", phrases: ["DRIVER S LICENSE", "DRIVERS LICENSE", "LAND TRANSPORTATION OFFICE", "NON PROFESSIONAL", "PROFESSIONAL DRIVER"] },
  { id: "umid", phrases: ["UNIFIED MULTI PURPOSE", "UMID", "SOCIAL SECURITY SYSTEM", "GOVERNMENT SERVICE INSURANCE"] },
  { id: "passport", phrases: ["PASSPORT", "PASAPORTE"] },
  { id: "tin_id", phrases: ["TAX IDENTIFICATION", "BUREAU OF INTERNAL REVENUE", "TAXPAYER IDENTIFICATION"] },
  { id: "postal_id", phrases: ["POSTAL IDENTITY CARD", "PHLPOST", "PHILIPPINE POSTAL"] },
  { id: "voters_id", phrases: ["COMMISSION ON ELECTIONS", "COMELEC", "VOTER"] },
  { id: "senior_citizen_id", phrases: ["SENIOR CITIZEN", "OSCA"] },
  { id: "pwd_id", phrases: ["PERSONS WITH DISABILITY", "PERSON WITH DISABILITY", "PWD"] },
  { id: "school_id", phrases: ["STUDENT", "UNIVERSITY", "COLLEGE", "SCHOOL"] },
  { id: "employee_id", phrases: ["EMPLOYEE", "EMPLOYEE NO"] },
];

// How each type's number is shaped. `pattern` runs on normalized text with the
// separators kept as spaces, so "1234-5678" arrives as "1234 5678".
const ID_NUMBER_SHAPES = {
  philsys: { pattern: /\b\d{4} ?\d{4} ?\d{4} ?\d{4}\b/, labels: ["PCN", "PHILSYS CARD NUMBER", "ID NUMBER"] },
  drivers_license: { pattern: /\b[A-Z]\d{2} ?\d{2} ?\d{6}\b/, labels: ["LICENSE NO", "LICENSE NUMBER", "LIC NO"] },
  umid: { pattern: /\b\d{4} ?\d{7} ?\d\b/, labels: ["CRN", "COMMON REFERENCE NUMBER"] },
  passport: { pattern: /\b[A-Z]\d{7}[A-Z]?\b/, labels: ["PASSPORT NO", "PASAPORTE BLG"] },
  tin_id: { pattern: /\b\d{3} ?\d{3} ?\d{3}(?: ?\d{3,5})?\b/, labels: ["TIN"] },
  postal_id: { pattern: /\b[A-Z0-9]{12,13}\b/, labels: ["PRN", "POSTAL REFERENCE NUMBER"] },
};

const GENERIC_NUMBER = /\b[A-Z0-9]{2,6}(?: ?[A-Z0-9]{2,8}){1,4}\b/;
const GENERIC_LABELS = ["ID NO", "ID NUMBER", "NUMBER", "NO"];

/** The ID type whose printed phrases appear in the text, or "" when none do. */
const detectIdType = (rawText) => {
  const text = ` ${normalizeText(rawText)} `;
  const hit = ID_TYPE_MARKERS.find(({ phrases }) => phrases.some((phrase) => text.includes(` ${phrase} `)));
  return hit ? hit.id : "";
};

const shapeFor = (idType) => ID_NUMBER_SHAPES[idType] ?? { pattern: GENERIC_NUMBER, labels: GENERIC_LABELS };

module.exports = { detectIdType, shapeFor, ID_TYPE_MARKERS };
