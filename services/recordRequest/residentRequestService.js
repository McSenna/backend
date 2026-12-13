"use strict";

// The resident's side: submit, list, read, answer a question, cancel. Every
// query is scoped to the signed-in resident, so another resident's request
// answers "not found", never "forbidden" (which would confirm it exists).

const mongoose = require("mongoose");
const RecordRequest = require("../../models/RecordRequest");
const { STATUSES: S, OPEN_STATUSES, PURPOSE_VALUES, LIMITS, DELIVERY_STATES: D } = require("../../config/recordRequests");
const { readScope, countScopeRecords } = require("./recordSelection");
const { readEmailStatus, normalizeEmail } = require("./accountEmail");
const { moveRequest, eventOf } = require("./statusRules");
const { destroyReleaseFile } = require("./releaseFile");
const { badRequest, conflict, notFound, tooManyRequests } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const REQUEST_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
const invalid = (message) => badRequest(message, ERROR_CODES.VALIDATION_ERROR);

const readText = (value, max, emptyMessage) => {
  const text = String(value ?? "").trim();
  if (!text && emptyMessage) throw invalid(emptyMessage);
  if (text.length > max) throw invalid(`Keep it under ${max} characters.`);
  return text;
};

const readPurpose = (body) => {
  const purpose = String(body?.purpose ?? "");
  if (!PURPOSE_VALUES.includes(purpose)) throw invalid("Choose why you need your records.");
  const details = readText(body?.purposeDetails, LIMITS.purposeDetailsMax, purpose === "other" ? "Tell us why you need your records." : null);
  return { purpose, purposeDetails: details };
};

const ownRequest = async (residentId, id) => {
  if (!mongoose.isValidObjectId(id)) throw notFound("This request could not be found.");
  const request = await RecordRequest.findOne({ _id: id, resident: residentId });
  if (!request) throw notFound("This request could not be found.");
  return request;
};

const submitRequest = async (residentId, body) => {
  const requestKey = String(body?.requestKey ?? "");
  if (!REQUEST_KEY.test(requestKey)) throw invalid("Reload the page and try again.");

  const repeat = await RecordRequest.findOne({ resident: residentId, requestKey });
  if (repeat) return { request: repeat, created: false };

  const email = await readEmailStatus(residentId);
  if (!email.verified) throw badRequest("Verify your email before you send a request.", "EMAIL_NOT_VERIFIED");
  if (normalizeEmail(body?.confirmEmail) !== normalizeEmail(email.email)) {
    throw conflict("Your email changed. Check the address and confirm it again.", ERROR_CODES.CONFLICT);
  }

  const scope = readScope(body?.scope);
  const { purpose, purposeDetails } = readPurpose(body);

  if (await RecordRequest.exists({ resident: residentId, open: true })) {
    throw conflict("You already have a request in progress. Wait for it to finish or cancel it first.", ERROR_CODES.CONFLICT);
  }
  const recent = await RecordRequest.countDocuments({ resident: residentId, submittedAt: { $gte: new Date(Date.now() - DAY_MS) } });
  if (recent >= LIMITS.submissionsPerDay) throw tooManyRequests("You have sent several requests today. Try again tomorrow.");

  const count = await countScopeRecords(residentId, scope);
  if (count === 0) throw invalid("No records match what you chose. Choose all records or a wider date range.");
  if (count > LIMITS.maxRecords) throw invalid("That covers too many records for one copy. Choose a shorter date range.");

  const now = new Date();
  try {
    const request = await RecordRequest.create({
      resident: residentId,
      requestKey,
      scope,
      purpose,
      purposeDetails,
      deliveryEmail: normalizeEmail(email.email),
      status: S.SUBMITTED,
      open: true,
      submittedAt: now,
      events: [eventOf({ type: "submitted", actor: residentId, actorRole: "resident", to: S.SUBMITTED, at: now })],
    });
    return { request, created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    // A double submit with the same key lands here: answer with the first one.
    const same = await RecordRequest.findOne({ resident: residentId, requestKey });
    if (same) return { request: same, created: false };
    throw conflict("You already have a request in progress. Wait for it to finish or cancel it first.", ERROR_CODES.CONFLICT);
  }
};

const listRequests = (residentId) =>
  RecordRequest.find({ resident: residentId }).sort({ submittedAt: -1 }).limit(50);

const replyToRequest = async (residentId, id, body) => {
  const request = await ownRequest(residentId, id);
  const text = readText(body?.message, LIMITS.messageMax, "Write your answer to the health center.");
  const now = new Date();
  return moveRequest({
    id: request._id,
    from: S.MORE_INFO_NEEDED,
    to: S.SUBMITTED,
    actor: residentId,
    actorRole: "resident",
    match: { resident: residentId },
    push: { messages: { kind: "reply", author: residentId, authorRole: "resident", body: text, at: now } },
    eventType: "resubmitted",
    set: { infoRequestedAt: null },
    now,
  });
};

const cancelRequest = async (residentId, id) => {
  const request = await ownRequest(residentId, id);
  if (!OPEN_STATUSES.includes(request.status)) throw conflict("This request is already finished, so it cannot be cancelled.", ERROR_CODES.CONFLICT);
  if (request.delivery?.state === D.SENDING) throw conflict("Your records are being emailed right now, so this request can no longer be cancelled.", ERROR_CODES.CONFLICT);
  const cancelled = await moveRequest({
    id: request._id,
    from: request.status,
    to: S.CANCELLED,
    actor: residentId,
    actorRole: "resident",
    match: { resident: residentId, "delivery.state": { $ne: D.SENDING } },
    eventType: "cancelled",
  });
  await destroyReleaseFile(request._id);
  return cancelled;
};

module.exports = { submitRequest, listRequests, ownRequest, replyToRequest, cancelRequest };
