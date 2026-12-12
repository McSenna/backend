"use strict";

// What each side sees of a request. Residents get their own request with the
// health center's messages and the next step; they never see staff names,
// internal revocation notes or delivery error codes. Reviewers get the decision
// trail with names and the delivery attempts with what to do next.

const { STATUSES: S, DELIVERY_STATES: D, PURPOSES, OPEN_STATUSES, LIMITS } = require("../../config/recordRequests");
const { getCategory } = require("../../config/consultationCategories");
const { failureMessage } = require("./deliveryChecks");

const RESIDENT_MESSAGE_KINDS = new Set(["info_request", "reply", "denial"]);
const purposeLabel = (value) => PURPOSES.find((purpose) => purpose.value === value)?.label ?? "";
const referenceOf = (request) => String(request._id).slice(-8).toUpperCase();
const latestDecision = (request) => request.decisions?.[request.decisions.length - 1] ?? null;

const residentDelivery = (request) => {
  const delivery = request.delivery || {};
  if (request.status === S.SENT) return { state: "sent", sentAt: delivery.sentAt };
  if (![S.APPROVED, S.READY_FOR_DELIVERY].includes(request.status)) return { state: "not_started", sentAt: null };
  if (delivery.failureCode === "EMAIL_NOT_VERIFIED") return { state: "needs_email", sentAt: null };
  return { state: [D.FAILED, D.UNCERTAIN].includes(delivery.state) ? "delayed" : "in_progress", sentAt: null };
};

const requiredActionOf = (request, delivery) => {
  if (request.status === S.MORE_INFO_NEEDED) return "reply";
  if (delivery.state === "needs_email") return "verify_email";
  return null;
};

const forResident = (request) => {
  const delivery = residentDelivery(request);
  const decision = latestDecision(request);
  const isOpen = OPEN_STATUSES.includes(request.status);
  return {
    id: String(request._id),
    reference: referenceOf(request),
    status: request.status,
    revision: request.revision,
    submittedAt: request.submittedAt,
    updatedAt: request.updatedAt,
    closedAt: request.closedAt,
    scope: request.scope,
    purpose: request.purpose,
    purposeLabel: purposeLabel(request.purpose),
    purposeDetails: request.purposeDetails,
    deliveryEmail: request.deliveryEmail,
    decision: decision ? { outcome: decision.outcome, role: decision.byRole, at: decision.at } : null,
    messages: (request.messages || [])
      .filter((message) => RESIDENT_MESSAGE_KINDS.has(message.kind))
      .map((message) => ({ kind: message.kind, fromResident: message.authorRole === "resident", body: message.body, at: message.at })),
    timeline: (request.events || [])
      .filter((event) => event.to)
      .map((event) => ({ status: event.to, at: event.at })),
    delivery,
    requiredAction: requiredActionOf(request, delivery),
    canCancel: isOpen && request.delivery?.state !== D.SENDING,
  };
};

const nameOf = (people, id) => (id ? people.get(String(id)) ?? null : null);

const forReviewer = (request, { resident, people, records, recordCount }) => {
  const delivery = request.delivery || {};
  const decidable = request.status === S.UNDER_REVIEW;
  const releasable = [S.APPROVED, S.READY_FOR_DELIVERY].includes(request.status);
  return {
    id: String(request._id),
    reference: referenceOf(request),
    status: request.status,
    revision: request.revision,
    submittedAt: request.submittedAt,
    updatedAt: request.updatedAt,
    resident,
    scope: request.scope,
    serviceLabels: (request.scope?.services || []).map((key) => getCategory(key)?.label ?? key),
    purpose: request.purpose,
    purposeLabel: purposeLabel(request.purpose),
    purposeDetails: request.purposeDetails,
    noteMax: LIMITS.messageMax,
    records: records ? { count: recordCount, items: records } : null,
    decisions: (request.decisions || []).map((entry) => ({ outcome: entry.outcome, role: entry.byRole, at: entry.at, by: nameOf(people, entry.by) })),
    messages: (request.messages || []).map((message) => ({
      kind: message.kind,
      fromResident: message.authorRole === "resident",
      body: message.body,
      at: message.at,
      by: message.authorRole === "resident" ? null : nameOf(people, message.author),
    })),
    events: (request.events || []).map((event) => ({ type: event.type, from: event.from, to: event.to, at: event.at, code: event.code, role: event.actorRole, by: nameOf(people, event.actor) })),
    delivery: {
      state: delivery.state,
      failureCode: delivery.failureCode,
      failureMessage: failureMessage(delivery.failureCode),
      sentAt: delivery.sentAt,
      recordCount: delivery.recordCount,
      attempts: (delivery.attempts || []).map((attempt) => ({ at: attempt.at, outcome: attempt.outcome, code: attempt.code, message: failureMessage(attempt.code), by: nameOf(people, attempt.by) })),
    },
    actions: {
      canStartReview: request.status === S.SUBMITTED,
      canDecide: decidable,
      canRevoke: releasable && delivery.state !== D.SENDING,
      canRetry: releasable && [D.FAILED, D.UNCERTAIN, D.NONE].includes(delivery.state) && !delivery.sentAt,
      retryNeedsAcknowledge: delivery.state === D.UNCERTAIN,
    },
  };
};

/** One row of the reviewer queue: enough to pick a request, nothing clinical. */
const queueRow = (request, residentName) => ({
  id: String(request._id),
  reference: referenceOf(request),
  status: request.status,
  submittedAt: request.submittedAt,
  updatedAt: request.updatedAt,
  residentName,
  scopeMode: request.scope?.mode,
  purposeLabel: purposeLabel(request.purpose),
  deliveryState: request.delivery?.state ?? D.NONE,
  deliveryFailed: [D.FAILED, D.UNCERTAIN].includes(request.delivery?.state),
});

module.exports = { forResident, forReviewer, queueRow, referenceOf };
