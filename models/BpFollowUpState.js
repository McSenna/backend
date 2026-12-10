"use strict";
const mongoose = require("mongoose");
const { RESULTS, STATES } = require("../config/bpFollowUp");

// Where blood pressure follow-up automation stands for one patient, and the last changes to
// it. Derived: reconcile.js rewrites it from the records, the settings and the appointments,
// so it can always be rebuilt. It holds a classification, so only the designated
// administrator's panel reads it; system logs point here by id and never copy it.
const bands = new mongoose.Schema({ systolic: { type: String, default: null }, diastolic: { type: String, default: null } }, { _id: false });

const entry = {
  state: { type: String, enum: STATES, required: true },
  result: { type: String, enum: [...RESULTS, null], default: null },
  bands: { type: bands, default: undefined },
  record: { type: mongoose.Schema.Types.ObjectId, ref: "MedicalRecord", default: null },
  readingOn: { type: String, default: null },
  configRevision: { type: Number, default: null },
  appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment", default: null },
  followUpOn: { type: String, default: null },
  // Newer BP records skipped because their numbers could not be used.
  skippedNewer: { type: Number, default: 0 },
};

const schema = new mongoose.Schema(
  {
    // "user:<account id>" or, for a master list resident with no account, "master:<id>".
    subjectKey: { type: String, required: true, unique: true },
    resident: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null, index: true },
    masterResidentId: { type: String, default: null },
    ...entry,
    changedAt: { type: Date, required: true },
    history: { type: [new mongoose.Schema({ at: { type: Date, required: true }, ...entry }, { _id: false })], default: [] },
  },
  { timestamps: true }
);

schema.index({ state: 1, changedAt: -1 });

module.exports = mongoose.model("BpFollowUpState", schema, "bp_follow_up_states");
