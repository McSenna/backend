"use strict";

const mongoose = require("mongoose");
const {
  PRE_CONSULTATION_ANSWERS,
  PRE_CONSULTATION_DETAILS_MAX_LENGTH,
} = require("../config/preConsultation");

// Details are kept only with a "yes"; services/preConsultation clears them otherwise.
const AnswerSchema = new mongoose.Schema(
  {
    answer: { type: String, enum: PRE_CONSULTATION_ANSWERS, required: true },
    details: { type: String, default: "", trim: true, maxlength: PRE_CONSULTATION_DETAILS_MAX_LENGTH },
  },
  { _id: false }
);

// A resident's health background, one per account. Its own collection, so the
// answers never ride along with the account documents that staff lists read.
const PreConsultationSchema = new mongoose.Schema(
  {
    resident: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    medicalHistory: { type: AnswerSchema, required: true },
    currentMedications: { type: AnswerSchema, required: true },
    allergies: { type: AnswerSchema, required: true },
    // The first time the form was sent; later edits move updatedAt only.
    completedAt: { type: Date, required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model("PreConsultation", PreConsultationSchema, "pre_consultations");
