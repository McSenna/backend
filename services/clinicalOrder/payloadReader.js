"use strict";

// Shared pieces of the prescription and lab request readers. Each reader picks
// only the keys it knows, so a request cannot set the prescriber, the patient or
// the status. Messages never repeat what was typed: they can reach error reports.

const { validationFailed } = require("../../utils/AppError");
const { LIMITS } = require("../../config/clinicalOrders");

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

const tooLong = (label, max) => `Shorten ${label} to ${max.toLocaleString("en-US")} characters or fewer.`;

/** Collects field errors under their key and throws them together, first message on top. */
const createErrors = () => {
  const fieldErrors = {};
  return {
    add: (key, message) => {
      if (!fieldErrors[key]) fieldErrors[key] = message;
    },
    throwIfAny: () => {
      const messages = Object.values(fieldErrors);
      if (messages.length === 0) return;
      const error = validationFailed(messages[0], messages);
      error.details = { ...(error.details ?? {}), fieldErrors };
      throw error;
    },
  };
};

/** Trimmed text, or "" when absent. A value over the limit is an error, never cut short. */
const readText = (source, key, { label, max, required = false, errorKey = key }, errors) => {
  const raw = source[key];
  const text = typeof raw === "string" ? raw.trim() : "";
  if (raw !== undefined && raw !== null && typeof raw !== "string") {
    errors.add(errorKey, `Enter ${label} as text.`);
    return "";
  }
  if (required && !text) {
    errors.add(errorKey, `Enter ${label}.`);
    return "";
  }
  if (text.length > max) {
    errors.add(errorKey, tooLong(label, max));
    return "";
  }
  return text;
};

// The form's retry key, read as medical record encoding reads it (masterlistPayload.js).
const readRequestKey = (source) => {
  const key = typeof source.requestKey === "string" ? source.requestKey.trim() : "";
  return key ? key.slice(0, LIMITS.requestKey) : null;
};

/** A required reason, for discontinuing a prescription or cancelling a lab request. */
const readReason = (body, label) => {
  const source = isPlainObject(body) ? body : {};
  const errors = createErrors();
  const reason = readText(source, "reason", { label, max: LIMITS.reason, required: true }, errors);
  errors.throwIfAny();
  return reason;
};

/** Runs a reader for one entry of a list, filing its field errors under `prefix.`. */
const readNested = (prefix, read) => {
  try {
    return read();
  } catch (error) {
    const fieldErrors = error?.details?.fieldErrors;
    if (!fieldErrors) throw error;
    error.details.fieldErrors = Object.fromEntries(
      Object.entries(fieldErrors).map(([key, message]) => [`${prefix}.${key}`, message])
    );
    throw error;
  }
};

module.exports = { isPlainObject, createErrors, readText, readRequestKey, readReason, readNested };
