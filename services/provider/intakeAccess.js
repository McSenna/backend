"use strict";

const { getCategory } = require("../../config/consultationCategories");

// The intake of a doctor visit is the resident's own words: the reason and the
// additional notes. Doctors read it one visit at a time through
// GET /appointments/:id/intake, which checks who is on duty and logs the read,
// so no list, action reply or realtime push sent to a doctor carries it.

const hasText = (value) => typeof value === "string" && value.trim().length > 0;

/** Check-ups and consultations: the services a doctor runs. */
const isIntakeService = (key) => getCategory(key)?.queueRole === "doctor";

const plain = (row) => (row && typeof row.toObject === "function" ? row.toObject() : row);

/** The row without the reason and notes; `hasIntake` says whether there is anything to open. */
const withoutIntake = (row) => {
  const value = plain(row);
  if (!value || typeof value !== "object" || !isIntakeService(value.consultationType)) return value;
  const { description, additionalNotes, ...rest } = value;
  return { ...rest, hasIntake: hasText(description) || hasText(additionalNotes) };
};

/** Doctors get rows without intake text; every other role keeps what it is sent today. */
const intakeForViewer = (role, value) => {
  if (role !== "doctor") return value;
  return Array.isArray(value) ? value.map(withoutIntake) : withoutIntake(value);
};

const onDutyIds = (mission) => (mission?.providers ?? []).map((id) => String(id?._id ?? id));

/**
 * Admins read every intake. A doctor reads it when on duty for the visit's
 * mission, or when the mission names no doctor (or there is no mission yet).
 */
const mayReadIntake = (user, mission) => {
  if (user?.role === "admin") return true;
  if (user?.role !== "doctor") return false;
  const ids = onDutyIds(mission);
  return ids.length === 0 || ids.includes(String(user.userId));
};

module.exports = { isIntakeService, withoutIntake, intakeForViewer, mayReadIntake };
