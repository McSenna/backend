"use strict";
// Settings for the midwife's immunization record editor (kape, 2026-11-26). The app reads them from
// POST /immunization/records/view. Listed for sign-off in maslogcare-immunization-record/CLINICAL_RULES.md.

/** Why a record is being changed. The app shows its own label for each key. */
const EDIT_REASONS = Object.freeze(["correcting_mistake", "other_facility", "baby_details", "other"]);

/** What the midwife checked before entering a dose given elsewhere. */
const PROOFS = Object.freeze(["baby_book", "referral_slip", "parent_report"]);

/** Product setting, not DOH text: a dose sooner than this after the previous one is only a warning. */
const INTERVAL_WARNING_DAYS = 28;

const NOTE_MAX_LENGTH = 500;
const FACILITY_MAX_LENGTH = 160;
const LOT_MAX_LENGTH = 120;
const REACTION_MAX_LENGTH = 2000;
const NAME_MAX_LENGTH = 120;

module.exports = { EDIT_REASONS, PROOFS, INTERVAL_WARNING_DAYS, NOTE_MAX_LENGTH, FACILITY_MAX_LENGTH, LOT_MAX_LENGTH, REACTION_MAX_LENGTH, NAME_MAX_LENGTH };
