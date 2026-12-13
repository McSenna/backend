"use strict";

// The initial pre-consultation: a resident's health background, asked once
// after they sign up. What brings them to a particular visit (reason, symptoms)
// stays on each booking and is not asked here.

// Kept on the account. Only sign-up sets "required"; accounts that existed before
// the form and accounts made by scripts stay "", and are asked while they have no
// medical record (services/preConsultation/preConsultationDue.js). Staff never are.
const PRE_CONSULTATION_STATUS = Object.freeze({
  NOT_ASKED: "",
  REQUIRED: "required",
  COMPLETED: "completed",
});

const PRE_CONSULTATION_QUESTIONS = Object.freeze(["medicalHistory", "currentMedications", "allergies"]);

// "unsure" is a real answer: a resident may not know, and a clinician should
// read that differently from "no".
const PRE_CONSULTATION_ANSWERS = Object.freeze(["yes", "no", "unsure"]);

const PRE_CONSULTATION_DETAILS_MAX_LENGTH = 1000;

// Spread into every account a resident creates by signing up.
const NEW_RESIDENT_PRE_CONSULTATION = Object.freeze({
  preConsultationStatus: PRE_CONSULTATION_STATUS.REQUIRED,
});

module.exports = {
  PRE_CONSULTATION_STATUS,
  PRE_CONSULTATION_QUESTIONS,
  PRE_CONSULTATION_ANSWERS,
  PRE_CONSULTATION_DETAILS_MAX_LENGTH,
  NEW_RESIDENT_PRE_CONSULTATION,
};
