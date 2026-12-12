"use strict";

// The reviewer's side (doctor and midwife only; the routes check the role and
// assertReviewer checks again here). Decisions must name the revision the
// reviewer saw and carry an explicit confirmation, so a stale screen, a second
// reviewer or a double click cannot decide a request twice.

const mongoose = require("mongoose");
const RecordRequest = require("../../models/RecordRequest");
const User = require("../../models/User");
const { STATUSES: S, DELIVERY_STATES: D, LIMITS } = require("../../config/recordRequests");
const { moveRequest } = require("./statusRules");
const { destroyReleaseFile } = require("./releaseFile");
const { listScopeSummary } = require("./recordSelection");
const { isEmailVerified } = require("./accountEmail");
const { getCategory } = require("../../config/consultationCategories");
const { badRequest, conflict, forbidden, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const REVIEWER_ROLES = new Set(["doctor", "midwife"]);
const QUEUE_VIEWS = Object.freeze({
  waiting: [S.SUBMITTED, S.UNDER_REVIEW],
  more_info: [S.MORE_INFO_NEEDED],
  delivery: [S.APPROVED, S.READY_FOR_DELIVERY],
  closed: [S.SENT, S.DENIED, S.CANCELLED, S.EXPIRED],
});

const invalid = (message) => badRequest(message, ERROR_CODES.VALIDATION_ERROR);

const assertReviewer = (user) => {
  if (!REVIEWER_ROLES.has(String(user?.role))) throw forbidden("Only a doctor or midwife may review records requests.");
};

const loadRequest = async (user, id) => {
  assertReviewer(user);
  if (!mongoose.isValidObjectId(id)) throw notFound("This request could not be found.");
  const request = await RecordRequest.findById(id);
  if (!request) throw notFound("This request could not be found.");
  // A staff account never owns a resident request, but the rule is kept explicit.
  if (String(request.resident) === String(user.userId)) throw forbidden("You cannot review your own request.");
  return request;
};

const readRevision = (body) => {
  const revision = Number(body?.revision);
  if (!Number.isInteger(revision) || revision < 0) throw invalid("Reload the request and try again.");
  return revision;
};

const readNote = (body, emptyMessage) => {
  const note = String(body?.note ?? "").trim();
  if (!note) throw invalid(emptyMessage);
  if (note.length > LIMITS.messageMax) throw invalid(`Keep the note under ${LIMITS.messageMax} characters.`);
  return note;
};

const actorOf = (user) => ({ _id: user.userId, role: user.role });

const listQueue = async (user, body) => {
  assertReviewer(user);
  const view = QUEUE_VIEWS[body?.view] ? body.view : "waiting";
  const requests = await RecordRequest.find({ status: { $in: QUEUE_VIEWS[view] } })
    .sort(view === "closed" ? { updatedAt: -1 } : { submittedAt: 1 })
    .limit(100)
    .lean();
  const residents = await User.find({ _id: { $in: requests.map((request) => request.resident) } }).select("fullname").lean();
  const names = new Map(residents.map((resident) => [String(resident._id), resident.fullname]));
  return { view, requests, names };
};

const readDetailContext = async (request) => {
  const account = await User.findById(request.resident).select("fullname dateOfBirth email emailVerifiedAt emailVerifiedAddress masterResidentId").lean();
  const peopleIds = [
    ...request.decisions.map((entry) => entry.by),
    ...request.messages.map((message) => message.author),
    ...request.events.map((event) => event.actor),
    ...(request.delivery?.attempts || []).map((attempt) => attempt.by),
  ].filter(Boolean);
  const people = await User.find({ _id: { $in: peopleIds }, role: { $ne: "resident" } }).select("fullname").lean();
  const summary = await listScopeSummary(request.resident, request.scope);
  return {
    resident: account
      ? {
          name: account.fullname,
          dateOfBirth: account.dateOfBirth,
          emailVerified: isEmailVerified(account) && account.email === request.deliveryEmail,
          linkedToMasterList: Boolean(account.masterResidentId),
        }
      : null,
    people: new Map(people.map((person) => [String(person._id), person.fullname])),
    recordCount: summary.length,
    records: summary.slice(0, LIMITS.maxRecords).map((record) => ({
      date: record.completedAt,
      service: getCategory(record.serviceType)?.label ?? "Health center visit",
      childProgram: Boolean(record.immunizationBabyId),
    })),
  };
};

const startReview = async (user, id) => {
  const request = await loadRequest(user, id);
  return moveRequest({ id: request._id, from: S.SUBMITTED, to: S.UNDER_REVIEW, actor: user.userId, actorRole: user.role, eventType: "review_started" });
};

const decide = async (user, id, body, { to, kind, eventType, extra = {} }) => {
  const request = await loadRequest(user, id);
  const revision = readRevision(body);
  const now = new Date();
  return moveRequest({
    id: request._id,
    from: S.UNDER_REVIEW,
    to,
    actor: user.userId,
    actorRole: user.role,
    match: { revision },
    eventType,
    now,
    set: extra.set ?? {},
    push: {
      ...(kind ? { decisions: { outcome: kind, by: user.userId, byRole: user.role, at: now } } : {}),
      ...(extra.message ? { messages: { ...extra.message, author: user.userId, authorRole: user.role, at: now } } : {}),
    },
  });
};

const approveRequest = (user, id, body) => {
  if (body?.confirm !== true) throw invalid("Confirm that you checked the request before approving it.");
  return decide(user, id, body, {
    to: S.APPROVED,
    kind: "approved",
    eventType: "approved",
    extra: { set: { approvedAt: new Date(), "delivery.state": D.NONE, "delivery.failureCode": null } },
  });
};

const denyRequest = (user, id, body) => {
  if (body?.confirm !== true) throw invalid("Confirm the denial before sending it.");
  const note = readNote(body, "Tell the resident why the request was denied.");
  return decide(user, id, body, { to: S.DENIED, kind: "denied", eventType: "denied", extra: { message: { kind: "denial", body: note } } });
};

const requestInfo = (user, id, body) => {
  const note = readNote(body, "Write what you need from the resident.");
  return decide(user, id, body, {
    to: S.MORE_INFO_NEEDED,
    eventType: "info_requested",
    extra: { set: { infoRequestedAt: new Date() }, message: { kind: "info_request", body: note } },
  });
};

const revokeApproval = async (user, id, body) => {
  const request = await loadRequest(user, id);
  const revision = readRevision(body);
  const note = readNote(body, "Write why the approval is being revoked.");
  if (![S.APPROVED, S.READY_FOR_DELIVERY].includes(request.status)) throw conflict("Only an approved request that was not sent can be revoked.", ERROR_CODES.CONFLICT);
  const now = new Date();
  const revoked = await moveRequest({
    id: request._id,
    from: request.status,
    to: S.UNDER_REVIEW,
    actor: user.userId,
    actorRole: user.role,
    match: { revision, "delivery.state": { $ne: D.SENDING } },
    eventType: "approval_revoked",
    now,
    set: { approvedAt: null, "delivery.state": D.NONE, "delivery.failureCode": null, "delivery.leaseUntil": null },
    push: { messages: { kind: "revocation", body: note, author: user.userId, authorRole: user.role, at: now } },
  });
  await destroyReleaseFile(request._id);
  return revoked;
};

const assertRetryable = async (user, id, body) => {
  const request = await loadRequest(user, id);
  readRevision(body);
  if (![S.APPROVED, S.READY_FOR_DELIVERY].includes(request.status)) throw conflict("Only an approved request that was not sent can be sent again.", ERROR_CODES.CONFLICT);
  if (request.delivery?.state === D.UNCERTAIN && body?.acknowledgeUncertain !== true) {
    throw conflict("The last email may have gone out. Confirm that you want to send it again.", "DELIVERY_UNCERTAIN");
  }
  return request;
};

module.exports = {
  REVIEWER_ROLES,
  QUEUE_VIEWS,
  listQueue,
  loadRequest,
  readDetailContext,
  startReview,
  approveRequest,
  denyRequest,
  requestInfo,
  revokeApproval,
  assertRetryable,
  actorOf,
};
