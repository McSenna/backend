"use strict";

// Reads the official fields an admin may set on a master list record. Anything
// else in the request (isActive, matchKeys, audit fields, account data)
// is ignored, so a request can never smuggle account or status data in.

const crypto = require("crypto");
const MasterResident = require("../../models/MasterResident");
const { RESIDENCY, MASTER_RESIDENT_ROLES } = require("../../config/residency");
const { validationFailed } = require("../../utils/AppError");
const { parseCalendarDate } = require("../../utils/calendarDate");

const OFFICIAL_FIELDS = Object.freeze([
  "firstName",
  "middleName",
  "lastName",
  "suffix",
  "dateOfBirth",
  "sex",
  "civilStatus",
  "barangay",
  "address",
  "role",
]);

const readOfficialFields = (body = {}) => {
  const fields = {};
  const fieldErrors = {};

  for (const field of OFFICIAL_FIELDS) {
    if (!(field in body)) continue;
    const value = body[field];

    if (field === "role") {
      if (typeof value === "string" && MASTER_RESIDENT_ROLES.includes(value.trim())) {
        fields.role = value.trim();
      } else fieldErrors.role = "Choose Resident, BHW, or Midwife";
      continue;
    }

    if (field === "dateOfBirth") {
      const date = parseCalendarDate(value);
      if (date) fields.dateOfBirth = date;
      else fieldErrors.dateOfBirth = "Enter the birth date as YYYY-MM-DD, for example 1990-04-12";
      continue;
    }

    if (value === null || value === undefined) fields[field] = "";
    else if (typeof value === "string") fields[field] = value.trim();
    else fieldErrors[field] = "This value must be text";
  }

  return { fields, fieldErrors };
};

const readMasterResidentId = (value) => (typeof value === "string" ? value.trim() : "");

// Used when the barangay's registry has no ID of its own for the person.
const generateMasterResidentId = async () => {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = `MSL-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
    if (!(await MasterResident.exists({ masterResidentId: candidate }))) return candidate;
  }
  throw new Error("Could not generate a unique master resident ID");
};

// The same IDs for a whole import, checked against the list in one query
// instead of one per record.
const generateMasterResidentIds = async (count) => {
  const ids = new Set();
  for (let attempt = 0; attempt < 5 && ids.size < count; attempt += 1) {
    const candidates = new Set();
    while (candidates.size < count - ids.size) {
      const candidate = `MSL-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
      if (!ids.has(candidate)) candidates.add(candidate);
    }
    const taken = new Set((await MasterResident.find({ masterResidentId: { $in: [...candidates] } }).select("masterResidentId").lean()).map((r) => r.masterResidentId));
    for (const candidate of candidates) if (!taken.has(candidate)) ids.add(candidate);
  }
  if (ids.size < count) throw new Error("Could not generate unique master resident IDs");
  return [...ids];
};

const fieldErrorsOf = (error) =>
  Object.fromEntries(
    Object.entries(error?.errors ?? {}).map(([path, detail]) => [path, detail.message])
  );

// Collects schema errors without echoing submitted values back.
const validateRecord = async (doc) => {
  try {
    await doc.validate();
    return {};
  } catch (error) {
    if (error?.name !== "ValidationError") throw error;
    // The key is derived from the birth date, so it is only ever missing because
    // the birth date is, and that field already has its own message.
    const { identityKey, ...visible } = fieldErrorsOf(error);
    return visible;
  }
};

const assertNoFieldErrors = (fieldErrors) => {
  const messages = Object.values(fieldErrors);
  if (messages.length === 0) return;
  const error = validationFailed(messages[0], messages);
  error.details = { ...(error.details ?? {}), fieldErrors };
  throw error;
};

const buildNewRecord = async (body, adminId) => {
  const { fields, fieldErrors } = readOfficialFields(body);
  const masterResidentId =
    readMasterResidentId(body?.masterResidentId) || (await generateMasterResidentId());

  const doc = new MasterResident({
    ...fields,
    barangay: fields.barangay || RESIDENCY.barangay,
    masterResidentId,
    createdBy: adminId,
    updatedBy: adminId,
  });

  return { doc, fieldErrors: { ...(await validateRecord(doc)), ...fieldErrors } };
};

module.exports = {
  OFFICIAL_FIELDS,
  generateMasterResidentIds,
  readOfficialFields,
  buildNewRecord,
  validateRecord,
  assertNoFieldErrors,
};
