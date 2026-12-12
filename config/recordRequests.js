"use strict";

// Medical records requests: a resident asks for a copy of their records, a
// doctor or midwife decides, and only an approved request is turned into a PDF
// and emailed to the resident's verified address (kape, 2026-12-12).

const STATUSES = Object.freeze({
  SUBMITTED: "submitted",
  UNDER_REVIEW: "under_review",
  MORE_INFO_NEEDED: "more_info_needed",
  APPROVED: "approved",
  DENIED: "denied",
  READY_FOR_DELIVERY: "ready_for_delivery",
  SENT: "sent",
  EXPIRED: "expired",
  CANCELLED: "cancelled",
});

const S = STATUSES;

// Every allowed move. "Draft" is the resident's unsent form on their own device:
// nothing is stored on the server until they submit.
const TRANSITIONS = Object.freeze({
  [S.SUBMITTED]: [S.UNDER_REVIEW, S.CANCELLED],
  [S.UNDER_REVIEW]: [S.APPROVED, S.DENIED, S.MORE_INFO_NEEDED, S.CANCELLED],
  [S.MORE_INFO_NEEDED]: [S.SUBMITTED, S.CANCELLED, S.EXPIRED],
  // Back to under_review is a revoked approval: the prepared file is destroyed.
  [S.APPROVED]: [S.READY_FOR_DELIVERY, S.UNDER_REVIEW, S.CANCELLED, S.EXPIRED],
  [S.READY_FOR_DELIVERY]: [S.SENT, S.UNDER_REVIEW, S.CANCELLED, S.EXPIRED],
  [S.SENT]: [],
  [S.DENIED]: [],
  [S.EXPIRED]: [],
  [S.CANCELLED]: [],
});

const OPEN_STATUSES = Object.freeze([
  S.SUBMITTED,
  S.UNDER_REVIEW,
  S.MORE_INFO_NEEDED,
  S.APPROVED,
  S.READY_FOR_DELIVERY,
]);

// Only these statuses may have a PDF built or sent.
const RELEASABLE_STATUSES = Object.freeze([S.APPROVED, S.READY_FOR_DELIVERY]);

const DELIVERY_STATES = Object.freeze({
  NONE: "none",
  PREPARING: "preparing",
  SENDING: "sending",
  SENT: "sent",
  FAILED: "failed",
  // The email service may or may not have accepted the message (a timeout).
  UNCERTAIN: "uncertain",
});

const PURPOSES = Object.freeze([
  { value: "personal_copy", label: "Personal copy" },
  { value: "continuing_care", label: "Care with another doctor or hospital" },
  { value: "insurance_claim", label: "Insurance or benefit claim" },
  { value: "school_or_work", label: "School or work requirement" },
  { value: "legal", label: "Legal requirement" },
  { value: "other", label: "Other" },
]);

const PURPOSE_VALUES = Object.freeze(PURPOSES.map((purpose) => purpose.value));

const LIMITS = Object.freeze({
  purposeDetailsMax: 500,
  messageMax: 1000,
  // Ceiling on records in one PDF; a wider request is asked to narrow its dates.
  maxRecords: 300,
  maxPdfBytes: 5 * 1024 * 1024,
  submissionsPerDay: 5,
  // How far back a date range may start.
  earliestYear: 1990,
});

const day = 24 * 60 * 60 * 1000;
const numberFromEnv = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
};

const timing = () => ({
  // An approved request must be delivered within this window, or it expires and
  // its file is destroyed.
  releaseWindowMs: numberFromEnv("RECORD_RELEASE_WINDOW_DAYS", 7) * day,
  // A request waiting on the resident's answer expires after this.
  moreInfoWindowMs: numberFromEnv("RECORD_MORE_INFO_WINDOW_DAYS", 30) * day,
  // A delivery that stops mid-way (a crash) is released for staff after this.
  deliveryLeaseMs: 2 * 60 * 1000,
});

// The project's policy on emailing health records as attachments. Off unless the
// server says "allowed", so a missing setting never sends anything.
const attachmentsAllowed = () =>
  String(process.env.RECORD_EMAIL_ATTACHMENTS || "").trim().toLowerCase() === "allowed";

const releaseSecret = () => String(process.env.RECORD_RELEASE_SECRET || "");

module.exports = {
  STATUSES,
  TRANSITIONS,
  OPEN_STATUSES,
  RELEASABLE_STATUSES,
  DELIVERY_STATES,
  PURPOSES,
  PURPOSE_VALUES,
  LIMITS,
  timing,
  attachmentsAllowed,
  releaseSecret,
};
