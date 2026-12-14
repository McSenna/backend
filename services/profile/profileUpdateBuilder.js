"use strict";

const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { normalizeProfilePhoto } = require("../../utils/profilePhoto");
const { CIVIL_STATUS_OPTIONS, CIVIL_STATUS_MESSAGE } = require("../../config/residency");
const { DOCTOR_NUMBER_FIELDS, DOCTOR_NUMBER_MAX, DOCTOR_NUMBER_PATTERN } = require("../../config/doctorNumbers");
const {
  buildAddressLine,
  buildFullName,
  isValidAddress,
  isValidFullName,
  isValidPhMobile,
  normalizeAddress,
  normalizePhMobile,
  validateDateOfBirth,
} = require("../../utils/validation");

const EDITABLE_FIELDS = [
  "fullname",
  "firstName",
  "middleName",
  "surname",
  "dateOfBirth",
  "phone",
  "address",
  "profilePhoto",
  "civilStatus",
  "purok",
  "street",
  ...Object.keys(DOCTOR_NUMBER_FIELDS),
];

const ADDRESS_PART_MAX = 100;

const NAME_PARTS = {
  firstName: { label: "First name", required: true },
  middleName: { label: "Middle name", required: false },
  surname: { label: "Last name", required: true },
};

/** `fieldErrors` names the input the message belongs to, so a form can show it in place. */
const invalid = (message, field) =>
  badRequest(message, ERROR_CODES.VALIDATION_ERROR, field ? { fieldErrors: { [field]: message } } : undefined);

const GENDER_LOCKED_MESSAGE = "Gender is set when the account is registered and cannot be changed.";
const normalizeGender = (value) => String(value ?? "").trim().toLowerCase();

/**
 * Gender is recorded once, at registration, and never edited afterwards. A form
 * that sends back the value already stored is accepted (nothing changes); any
 * other value is refused, so no client can rewrite it.
 */
const assertGenderUnchanged = (body, current) => {
  if (!("gender" in body)) return;
  if (normalizeGender(body.gender) !== normalizeGender(current.gender)) throw invalid(GENDER_LOCKED_MESSAGE);
};

const readNamePart = (body, field) => {
  const { label, required } = NAME_PARTS[field];
  const value = String(body[field] ?? "").trim();

  if (required && value.length < 2) {
    throw invalid(`${label} must be at least 2 characters.`);
  }
  if (value.length > 50) {
    throw invalid(`${label} must not exceed 50 characters.`);
  }

  return value;
};

/** A purok or street sent in the body, or the stored one when only the other was sent. Both are required. */
const readAddressPart = (body, field, label, stored) => {
  const value = String((field in body ? body[field] : stored) ?? "").trim();
  if (!value) throw invalid(`${label} is required.`, field);
  if (value.length > ADDRESS_PART_MAX) throw invalid(`${label} must not exceed ${ADDRESS_PART_MAX} characters.`, field);
  return value;
};

const resolveFullName = (body, update, current) => {
  const touchedParts = Object.keys(NAME_PARTS).some((field) => field in update);

  if (touchedParts) {
    return buildFullName(
      update.firstName ?? current.firstName,
      update.middleName ?? current.middleName,
      update.surname ?? current.surname,
      current.suffix
    );
  }

  return "fullname" in body ? String(body.fullname ?? "").trim() : null;
};

/** First word, last word, and whatever sits between, leaving a stored suffix out of the surname. */
const namePartsFromFullName = (fullname, suffix = "") => {
  const words = fullname.trim().split(/\s+/);
  if (suffix && words.length > 1 && words[words.length - 1].toLowerCase() === suffix.trim().toLowerCase()) words.pop();
  return {
    firstName: words[0],
    middleName: words.slice(1, -1).join(" "),
    surname: words.length > 1 ? words[words.length - 1] : "",
  };
};

const DOCTOR_ONLY_MESSAGE = "Only doctors have License, PTR and S2 numbers.";

/** License, PTR and S2: a doctor's own, each optional (blank clears it). */
const readDoctorNumbers = (body, current, update) => {
  const sent = Object.keys(DOCTOR_NUMBER_FIELDS).filter((field) => field in body);
  if (!sent.length) return;
  if (current.role !== "doctor") throw invalid(DOCTOR_ONLY_MESSAGE, sent[0]);
  sent.forEach((field) => {
    const label = DOCTOR_NUMBER_FIELDS[field];
    const value = String(body[field] ?? "").trim().replace(/\s+/g, " ");
    if (value.length > DOCTOR_NUMBER_MAX) throw invalid(`${label} must not exceed ${DOCTOR_NUMBER_MAX} characters.`, field);
    if (!DOCTOR_NUMBER_PATTERN.test(value)) {
      throw invalid(`${label} can use letters, numbers, spaces, dashes, slashes and periods only.`, field);
    }
    update[field] = value;
  });
};

const buildProfileUpdate = (body, current) => {
  assertGenderUnchanged(body, current);
  const update = {};

  Object.keys(NAME_PARTS).forEach((field) => {
    if (field in body) update[field] = readNamePart(body, field);
  });

  if ("dateOfBirth" in body) {
    const result = validateDateOfBirth(body.dateOfBirth);
    if (!result.isValid) throw invalid(result.error);
    update.dateOfBirth = new Date(body.dateOfBirth);
  }

  if ("phone" in body) {
    const phone = String(body.phone ?? "").trim();
    if (phone && !isValidPhMobile(phone)) {
      throw invalid("Please provide a valid PH mobile number.", "phone");
    }
    update.phone = phone ? normalizePhMobile(phone) : "";
  }

  if ("address" in body) {
    const address = String(body.address ?? "").trim();
    if (!isValidAddress(address)) {
      throw invalid("Address must be between 5 and 255 characters.", "address");
    }
    update.address = address;
  }

  if ("civilStatus" in body) {
    const civilStatus = String(body.civilStatus ?? "").trim().toLowerCase();
    if (civilStatus && !CIVIL_STATUS_OPTIONS.includes(civilStatus)) throw invalid(CIVIL_STATUS_MESSAGE, "civilStatus");
    update.civilStatus = civilStatus;
  }

  // Purok and street rewrite the stored address parts and the one-line address
  // built from them, exactly as registration does, so the two never disagree.
  if ("purok" in body || "street" in body) {
    const parts = current.addressDetails ?? {};
    const purok = readAddressPart(body, "purok", "Purok", parts.houseNumberOrPurok);
    const street = readAddressPart(body, "street", "Street or sitio", parts.street);
    const addressDetails = normalizeAddress({ ...parts, houseNumberOrPurok: purok, street });
    update.addressDetails = addressDetails;
    update.address = buildAddressLine(addressDetails);
  }

  if ("profilePhoto" in body) {
    const normalized = normalizeProfilePhoto(body.profilePhoto);
    if (!normalized.ok) {
      throw badRequest(normalized.message, ERROR_CODES.INVALID_PHOTO);
    }
    update.profilePhoto = normalized.profilePhoto;
  }

  readDoctorNumbers(body, current, update);

  const fullname = resolveFullName(body, update, current);
  if (fullname !== null) {
    if (!isValidFullName(fullname)) {
      throw invalid("Full name must be between 2 and 100 characters.");
    }
    update.fullname = fullname;
  }

  return update;
};

module.exports = { DOCTOR_ONLY_MESSAGE, EDITABLE_FIELDS, GENDER_LOCKED_MESSAGE, assertGenderUnchanged, buildProfileUpdate, namePartsFromFullName };
