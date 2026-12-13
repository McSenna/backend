"use strict";

// Which status changes are allowed. Writes also match on the status the user
// saw, so two people changing the same order cannot both succeed; the loser
// gets the conflict below and reloads.

const {
  PRESCRIPTION_TRANSITIONS,
  LAB_TRANSITIONS,
  LAB_RESULT_EDITABLE,
} = require("../../config/clinicalOrders");
const { conflict } = require("../../utils/AppError");

const PRESCRIPTION_LABELS = Object.freeze({
  draft: "a draft",
  issued: "issued",
  discontinued: "discontinued",
  completed: "completed",
});

// Same three words the app shows (kape, 2026-12-12): Pending, Submitted, Cancelled.
const LAB_LABELS = Object.freeze({
  ordered: "pending",
  sample_collected: "pending",
  processing: "pending",
  result_available: "submitted",
  reviewed: "submitted",
  cancelled: "cancelled",
});

const mayMove = (transitions, from, to) => Boolean(transitions[from]?.includes(to));

const canMovePrescription = (from, to) => mayMove(PRESCRIPTION_TRANSITIONS, from, to);
const canMoveLabRequest = (from, to) => mayMove(LAB_TRANSITIONS, from, to);
const canRecordLabResult = (status) => LAB_RESULT_EDITABLE.includes(status);

const assertPrescriptionMove = (from, to) => {
  if (canMovePrescription(from, to)) return;
  throw conflict(`This prescription is ${PRESCRIPTION_LABELS[from] ?? "in another state"} now, so it cannot change that way. Reload to see its current status.`);
};

const assertDraft = (status) => {
  if (status === "draft") return;
  throw conflict("This prescription was already issued, so it cannot be edited. Reload to see its current status.");
};

const assertLabMove = (from, to) => {
  if (canMoveLabRequest(from, to)) return;
  throw conflict(`This lab request is ${LAB_LABELS[from] ?? "in another state"} now, so it cannot change that way. Reload to see its current status.`);
};

const assertResultEditable = (status) => {
  if (canRecordLabResult(status)) return;
  throw conflict(`This lab request is ${LAB_LABELS[status] ?? "closed"}, so its result can no longer change. Reload to see its current status.`);
};

module.exports = {
  canMovePrescription,
  canMoveLabRequest,
  canRecordLabResult,
  assertPrescriptionMove,
  assertDraft,
  assertLabMove,
  assertResultEditable,
};
