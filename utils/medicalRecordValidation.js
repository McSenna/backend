"use strict";

const { COMMON_FIELDS, FOLLOW_UP_FIELDS, getServiceFields } = require("../config/medicalRecordFields");
const { isFollowUpStatus } = require("../config/medicalRecordFields/healthStatus");

const MAX_TEXT = 4000;

function coerceText(value, maxLength = MAX_TEXT) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLength);
}

function coerceNumber(field, value, errors) {
  if (value === null || value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n)) {
    errors.push(`${field.label} must be a number.`);
    return undefined;
  }
  if (typeof field.min === "number" && n < field.min) {
    errors.push(`${field.label} must be at least ${field.min}.`);
    return undefined;
  }
  if (typeof field.max === "number" && n > field.max) {
    errors.push(`${field.label} must be at most ${field.max}.`);
    return undefined;
  }
  return n;
}

function coerceDate(field, value, errors) {
  if (value === null || value === undefined || value === "") return undefined;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    errors.push(`${field.label} is not a valid date.`);
    return undefined;
  }
  return d;
}

function dayKeyOf(raw, date) {
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}/.test(raw.trim())) return raw.trim().slice(0, 10);
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function checkDateRange(field, raw, value, errors, visitDay) {
  if (!(value instanceof Date) || !field.when) return;
  const day = dayKeyOf(raw, value);
  if (field.when === "past" && day > dayKeyOf(null, new Date())) {
    errors.push(`${field.label} cannot be in the future.`);
  }
  if (field.when === "after_visit" && visitDay && day < visitDay) {
    errors.push(`${field.label} cannot be before the visit date.`);
  }
}

function coerceSelect(field, value, errors) {
  if (value === null || value === undefined || value === "") return undefined;
  const allowed = (field.options || []).map((o) => o.value);
  const v = String(value);
  if (!allowed.includes(v)) {
    errors.push(`${field.label} is not one of the available choices.`);
    return undefined;
  }
  return v;
}

function coerceField(field, value, errors) {
  switch (field.type) {
    case "number":
      return coerceNumber(field, value, errors);
    case "date":
      return coerceDate(field, value, errors);
    case "select":
      return coerceSelect(field, value, errors);
    case "boolean":
      return value === true || value === "true";
    case "text":
    case "textarea":
    default: {
      const text = coerceText(value, field.maxLength ?? MAX_TEXT);
      return text === "" ? undefined : text;
    }
  }
}

function isMissing(value) {
  return value === undefined || value === null || value === "";
}

// A reading where the top number is not the higher one is a typing mistake, never a patient's
// pressure. Only compared once both numbers passed their own range checks.
function checkBloodPressureOrder(serviceDetails, errors) {
  const { systolic, diastolic } = serviceDetails;
  if (typeof systolic !== "number" || typeof diastolic !== "number") return;
  if (systolic <= diastolic) {
    errors.push("Systolic must be higher than diastolic. Check both numbers and enter them again.");
  }
}

function validateMedicalRecordInput(categoryKey, input, { optionalKeys = [], visitDay = null } = {}) {
  const errors = [];
  const body = input && typeof input === "object" ? input : {};

  const read = (field, raw) => {
    const before = errors.length;
    const value = coerceField(field, raw, errors);
    checkDateRange(field, raw, value, errors, visitDay);
    const failed = errors.length > before;
    const required = field.required && !optionalKeys.includes(field.key);
    if (required && isMissing(value) && !failed) {
      errors.push(`${field.label} is required.`);
    }
    return value;
  };

  const common = {};
  for (const field of COMMON_FIELDS) {
    const value = read(field, body[field.key]);
    common[field.key] = value === undefined ? "" : value;
  }

  const serviceDetails = {};
  for (const field of getServiceFields(categoryKey)) {
    if (field.retired) continue;
    const value = read(field, body.serviceDetails?.[field.key]);
    if (value !== undefined) serviceDetails[field.key] = value;
  }
  checkBloodPressureOrder(serviceDetails, errors);
  for (const key of ["gestationalAgeWeeks", "gestationalAgeDays"]) {
    if (serviceDetails[key] !== undefined && !Number.isInteger(serviceDetails[key])) errors.push("Pregnancy age must use whole weeks and additional days.");
  }

  const statusField = FOLLOW_UP_FIELDS.find((f) => f.key === "healthStatus");
  const healthStatus = read(statusField, body.healthStatus) ?? null;
  const followUpRequired = isFollowUpStatus(healthStatus);
  const followUpField = FOLLOW_UP_FIELDS.find((f) => f.key === "followUpDate");
  let followUpDate = coerceDate(followUpField, body.followUpDate, errors);
  if (followUpRequired) checkDateRange(followUpField, body.followUpDate, followUpDate, errors, visitDay);

  if (!followUpRequired && followUpDate) {
    followUpDate = undefined;
  }

  return {
    ok: errors.length === 0,
    errors,
    value: {
      ...common,
      serviceDetails,
      healthStatus,
      followUpRequired,
      followUpDate: followUpDate ?? null,
    },
  };
}

module.exports = { validateMedicalRecordInput, coerceText, dayKeyOf };
