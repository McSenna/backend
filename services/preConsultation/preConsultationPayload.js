"use strict";

// Reads the three pre-consultation answers from a request. Only these keys are
// read, so a request cannot set the resident, the dates or the account status.
// Messages never repeat what was typed: they can end up in error reports.

const { validationFailed } = require("../../utils/AppError");
const {
  PRE_CONSULTATION_QUESTIONS,
  PRE_CONSULTATION_ANSWERS,
  PRE_CONSULTATION_DETAILS_MAX_LENGTH,
} = require("../../config/preConsultation");

const ANSWER_MISSING = {
  medicalHistory: "Answer the question about your health conditions.",
  currentMedications: "Answer the question about the medicines you take.",
  allergies: "Answer the question about allergies.",
};

const DETAILS_MISSING = {
  medicalHistory: "Name the conditions you have had, or choose No or Not sure.",
  currentMedications: "Name the medicines you take, or choose No or Not sure.",
  allergies: "Name what you are allergic to, or choose No or Not sure.",
};

const DETAILS_TOO_LONG = `Shorten this answer to ${PRE_CONSULTATION_DETAILS_MAX_LENGTH.toLocaleString("en-US")} characters or fewer.`;

const isPlainObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

// One question: { answer, details }. Details count only with "yes".
const readAnswer = (key, raw) => {
  const answer = isPlainObject(raw) && typeof raw.answer === "string" ? raw.answer.trim().toLowerCase() : "";
  if (!PRE_CONSULTATION_ANSWERS.includes(answer)) return { error: ANSWER_MISSING[key] };
  if (answer !== "yes") return { value: { answer, details: "" } };

  const details = typeof raw.details === "string" ? raw.details.trim() : "";
  if (!details) return { error: DETAILS_MISSING[key] };
  if (details.length > PRE_CONSULTATION_DETAILS_MAX_LENGTH) return { error: DETAILS_TOO_LONG };
  return { value: { answer, details } };
};

const readPreConsultation = (body) => {
  const source = isPlainObject(body) ? body : {};
  const answers = {};
  const fieldErrors = {};

  for (const key of PRE_CONSULTATION_QUESTIONS) {
    const { value, error } = readAnswer(key, source[key]);
    if (error) fieldErrors[key] = error;
    else answers[key] = value;
  }

  const messages = Object.values(fieldErrors);
  if (messages.length > 0) {
    const error = validationFailed(messages[0], messages);
    error.details = { ...(error.details ?? {}), fieldErrors };
    throw error;
  }
  return answers;
};

module.exports = { readPreConsultation };
