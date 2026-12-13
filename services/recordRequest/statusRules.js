"use strict";

// Moves a request from one status to another. Every move is one conditional
// update on the status (and, for staff decisions, the revision) the caller saw,
// so two reviewers, a double click or a retried request can change it only once.
// The loser gets a conflict and reloads.

const RecordRequest = require("../../models/RecordRequest");
const { TRANSITIONS, OPEN_STATUSES } = require("../../config/recordRequests");
const { conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const STATUS_WORDS = Object.freeze({
  submitted: "submitted",
  under_review: "under review",
  more_info_needed: "waiting for more information",
  approved: "approved",
  denied: "denied",
  ready_for_delivery: "ready for delivery",
  sent: "sent",
  expired: "expired",
  cancelled: "cancelled",
});

const canMove = (from, to) => Boolean(TRANSITIONS[from]?.includes(to));

const eventOf = ({ type, actor, actorRole, from = null, to = null, code = null, at = new Date() }) => ({
  type,
  at,
  actor: actor ?? null,
  actorRole,
  from,
  to,
  code,
});

const staleError = (current) =>
  conflict(
    current
      ? `This request is ${STATUS_WORDS[current.status] ?? "in another state"} now. Reload to see its current status.`
      : "This request changed. Reload to see its current status.",
    ERROR_CODES.CONFLICT
  );

/**
 * Applies one status move from the status the caller read. `match` narrows the
 * update further (owner, revision, delivery state); `set` and `push` add fields.
 * Throws a conflict when the request is no longer in `from` or the move is not allowed.
 */
const moveRequest = async ({ id, from, to, actor, actorRole, match = {}, set = {}, push = {}, eventType, code = null, now = new Date() }) => {
  if (!canMove(from, to)) throw staleError({ status: from });

  const event = eventOf({ type: eventType || `status_${to}`, actor, actorRole, from, to, code, at: now });
  const isOpen = OPEN_STATUSES.includes(to);

  const updated = await RecordRequest.findOneAndUpdate(
    { _id: id, status: from, ...match },
    {
      $set: { status: to, open: isOpen, ...(isOpen ? {} : { closedAt: now }), ...set },
      $inc: { revision: 1 },
      $push: { events: event, ...push },
    },
    { returnDocument: "after" }
  );
  if (updated) return updated;

  const current = await RecordRequest.findById(id).select("status").lean();
  if (!current) throw notFound("This request could not be found.");
  throw staleError(current.status === from ? null : current);
};

module.exports = { canMove, moveRequest, eventOf, staleError, STATUS_WORDS };
