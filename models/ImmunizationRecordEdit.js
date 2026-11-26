'use strict';
// One entry per save of the midwife's immunization record editor, written in the same transaction
// as the changes it describes (kape, 2026-11-26). Entries are never edited or removed.
const mongoose = require('mongoose');
const { EDIT_REASONS } = require('../config/immunizationRecordEdit');

const schema = new mongoose.Schema({
  babyId: { type: mongoose.Schema.Types.ObjectId, ref: 'Baby', required: true, immutable: true },
  // The baby's program medical record, when one exists.
  recordId: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalRecord', default: null, immutable: true },
  at: { type: Date, required: true, immutable: true },
  by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  byName: { type: String, required: true, maxlength: 120, immutable: true },
  reason: { type: String, enum: EDIT_REASONS, required: true, immutable: true },
  note: { type: String, maxlength: 500, default: '', immutable: true },
  // Plain-text lines, as the midwife saw them before saving.
  changes: { type: [String], required: true, immutable: true },
  diff: { type: new mongoose.Schema({ before: mongoose.Schema.Types.Mixed, after: mongoose.Schema.Types.Mixed }, { _id: false }), required: true, immutable: true },
}, { versionKey: false });

schema.index({ babyId: 1, at: -1 });

module.exports = mongoose.model('ImmunizationRecordEdit', schema);
