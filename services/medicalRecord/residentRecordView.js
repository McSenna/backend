"use strict";

const { readableServiceKeys } = require("./serviceOwnership");

/**
 * `notes` is declared in config/medicalRecordFields/sharedFields.js as
 * "Anything else worth recording. Not shown to the resident." Strip it from any
 * payload the resident receives so the field stays private to the care team.
 */
const STAFF_ONLY_FIELDS = Object.freeze(["notes"]);

// Audit and bookkeeping fields on encoded records. Staff read them through the
// Medical Records Masterlist; no resident payload carries them.
const INTERNAL_FIELDS = Object.freeze([
  "revisions",
  "createdBy",
  "createdByRole",
  "updatedBy",
  "updatedByRole",
  "requestKey",
  "duplicateAcknowledged",
  "masterResidentId",
  // Whether a draft exists on a baby program is staff workflow, not a clinical fact.
  "workflowStatus",
]);

// Visits that still hold their place in the day's line.
const HOLDS_PLACE = new Set(["confirmed", "rescheduled", "processing"]);

const idOf = (value) => String(value?._id ?? value ?? "");

const describeAccess = (record, user) => {
  const role = String(user?.role || "").trim().toLowerCase();
  const userId = String(user?.userId ?? "");

  return {
    role,
    isOwner: idOf(record.resident) === userId,
    isAuthor: idOf(record.provider) === userId || (Boolean(record.createdBy) && idOf(record.createdBy) === userId),
    // A staff role that may read this service sees the full staff view, not the resident one.
    ownsService: readableServiceKeys(user).includes(record.serviceType),
  };
};

const forResident = (record) => {
  const safe = { ...record };
  for (const field of [...STAFF_ONLY_FIELDS, ...INTERNAL_FIELDS]) delete safe[field];
  return safe;
};

/** A resident's appointment row: the linked medical record is populated whole, so it needs the same rule. */
// A booked visit carries its queue number, the same one its notice gave.
const appointmentForResident = (row) => {
  const view = row.medicalRecord && typeof row.medicalRecord === "object"
    ? { ...row, medicalRecord: forResident(row.medicalRecord) }
    : { ...row };
  for (const key of ["careEpisode", "sourceEncounter", "automationActiveKey", "automationEventKey", "automaticReason", "bpFollowUp", "schedulingHistory", "requestedImmunizationBabyId", "supersededBy", "immunizationAccountHistory", "queueKey"]) delete view[key];
  if (view.statusHistory) view.statusHistory = view.statusHistory.map(({ status, timestamp }) => ({status, timestamp}));
  view.queueNumber = HOLDS_PLACE.has(row.status) ? row.queueNumber ?? null : null;
  return view;
};

const withoutInternals = (record) => {
  const safe = { ...record };
  delete safe.requestKey;
  return safe;
};

const redactForViewer = (record, access) =>
  access.isAuthor || access.ownsService ? withoutInternals(record) : forResident(record);

module.exports = { STAFF_ONLY_FIELDS, describeAccess, forResident, appointmentForResident, redactForViewer };
