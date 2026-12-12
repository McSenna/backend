"use strict";

// Prepares and emails an approved request, at most once. A delivery first claims
// the request (delivery.state none/failed -> preparing) in one conditional
// update, so a second click, a retry or the worker running at the same moment
// find nothing to claim. Sending needs a second claim (preparing -> sending)
// that only succeeds while the request is still ready_for_delivery, so a cancel
// or a revoked approval made during preparation stops the email.

const RecordRequest = require("../../models/RecordRequest");
const { STATUSES: S, RELEASABLE_STATUSES, DELIVERY_STATES: D, timing } = require("../../config/recordRequests");
const { serverReadiness, recipientReadiness } = require("./deliveryChecks");
const { prepareFile } = require("./preparation");
const { readReleaseFile, destroyReleaseFile } = require("./releaseFile");
const { classifySendError, recordFailure, recordSent } = require("./deliveryOutcome");
const { moveRequest } = require("./statusRules");
const { logRequestAction } = require("./requestEffects");
const logger = require("../../utils/logger");

const referenceOf = (request) => String(request._id).slice(-8).toUpperCase();

const claim = async (id, { acknowledgeUncertain, now }) => {
  const claimable = acknowledgeUncertain ? [D.NONE, D.FAILED, D.UNCERTAIN] : [D.NONE, D.FAILED];
  return RecordRequest.findOneAndUpdate(
    {
      _id: id,
      status: { $in: RELEASABLE_STATUSES },
      "delivery.state": { $in: claimable },
      "delivery.sentAt": null,
    },
    { $set: { "delivery.state": D.PREPARING, "delivery.leaseUntil": new Date(now.getTime() + timing().deliveryLeaseMs), "delivery.failureCode": null } },
    { returnDocument: "after" }
  );
};

/**
 * Runs one delivery. Returns { outcome } where outcome is "sent", "failed",
 * "uncertain" or "not_claimed" (already sent, in progress, or not releasable).
 */
const deliverRequest = async (id, { actor = null, acknowledgeUncertain = false, send = require("../mailer").sendRecordsCopyEmail, now = new Date() } = {}) => {
  const claimed = await claim(id, { acknowledgeUncertain, now });
  if (!claimed) return { outcome: "not_claimed" };

  const serverCode = serverReadiness();
  if (serverCode) return recordFailure(claimed, serverCode, actor);
  const { code: recipientCode, account } = await recipientReadiness(claimed);
  if (recipientCode) return recordFailure(claimed, recipientCode, actor);

  let request = claimed;
  let file = await readReleaseFile(request._id);
  if (!file) {
    const prepared = await prepareFile(request, account);
    if (prepared.code) return recordFailure(request, prepared.code, actor);
    file = prepared.file;
  }
  if (request.status === S.APPROVED) {
    request = await moveRequest({
      id: request._id, from: S.APPROVED, to: S.READY_FOR_DELIVERY, actor: null, actorRole: "system",
      match: { "delivery.state": D.PREPARING }, set: { "delivery.recordCount": file.recordCount },
    }).catch(() => null);
    if (!request) {
      await destroyReleaseFile(claimed._id);
      return { outcome: "not_claimed" };
    }
    logRequestAction({ action: "RECORD_REQUEST_PREPARED", request });
  }

  const sending = await RecordRequest.findOneAndUpdate(
    { _id: request._id, status: S.READY_FOR_DELIVERY, "delivery.state": D.PREPARING },
    { $set: { "delivery.state": D.SENDING, "delivery.leaseUntil": new Date(Date.now() + timing().deliveryLeaseMs) } },
    { returnDocument: "after" }
  );
  if (!sending) {
    // Cancelled or revoked while the PDF was being made: nothing may go out.
    await destroyReleaseFile(request._id);
    return { outcome: "not_claimed" };
  }

  let result;
  try {
    result = await send({ to: account.email, fullname: account.fullname, reference: referenceOf(sending), pdf: file.pdf });
  } catch (error) {
    const { outcome, code } = classifySendError(error);
    return recordFailure(sending, code, actor, outcome);
  }
  if (result?.mock) return recordFailure(sending, "EMAIL_TEST_MODE", actor);
  return recordSent(sending, result?.messageId ?? null, actor);
};

/** Runs a delivery in the background after a response has been sent. */
const deliverLater = (id, options) => {
  setImmediate(() => {
    deliverRequest(id, options).catch((error) => {
      logger.error("Records request delivery crashed", { errorName: error?.name });
    });
  });
};

module.exports = { deliverRequest, deliverLater, referenceOf };
