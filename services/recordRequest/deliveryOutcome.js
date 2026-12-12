"use strict";

// Writes what really happened to a delivery attempt. Only an email the service
// accepted (not a mock, not a timeout) moves the request to Sent; a timeout is
// "uncertain" because the service may have accepted it, and is never retried
// without a person saying so.

const RecordRequest = require("../../models/RecordRequest");
const { STATUSES: S, DELIVERY_STATES: D } = require("../../config/recordRequests");
const { moveRequest } = require("./statusRules");
const { destroyReleaseFile } = require("./releaseFile");
const { logRequestAction, notifyResident } = require("./requestEffects");

// Failures where the connection never reached the email service, so nothing was sent.
const NEVER_CONNECTED = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

const classifySendError = (error) => {
  const code = error?.code || "EMAIL_UNKNOWN_ERROR";
  if (code !== "EMAIL_NETWORK_ERROR") return { outcome: "failed", code };
  const cause = error?.originalError?.cause?.code;
  return NEVER_CONNECTED.has(cause) ? { outcome: "failed", code } : { outcome: "uncertain", code };
};

/** `actor` is the staff member who pressed retry ({ _id, role }), or null for the system. */
const recordFailure = async (request, code, actor, outcome = "failed") => {
  const now = new Date();
  const by = actor?._id ?? null;
  const state = outcome === "uncertain" ? D.UNCERTAIN : D.FAILED;
  const updated = await RecordRequest.findOneAndUpdate(
    { _id: request._id, "delivery.state": { $in: [D.PREPARING, D.SENDING] } },
    {
      $set: { "delivery.state": state, "delivery.failureCode": code, "delivery.leaseUntil": null },
      $push: {
        "delivery.attempts": { at: now, by, outcome, code },
        events: { type: `delivery_${outcome}`, at: now, actor: by, actorRole: actor?.role ?? "system", code },
      },
      $inc: { revision: 1 },
    },
    { returnDocument: "after" }
  );
  if (updated) {
    logRequestAction({
      action: outcome === "uncertain" ? "RECORD_REQUEST_DELIVERY_UNCERTAIN" : "RECORD_REQUEST_DELIVERY_FAILED",
      request: updated,
      success: false,
      code,
    });
  }
  return { outcome, code };
};

const recordSent = async (request, messageId, actor) => {
  const now = new Date();
  const by = actor?._id ?? null;
  const sent = await moveRequest({
    id: request._id,
    from: S.READY_FOR_DELIVERY,
    to: S.SENT,
    actor: null,
    actorRole: "system",
    match: { "delivery.state": D.SENDING },
    set: { "delivery.state": D.SENT, "delivery.sentAt": now, "delivery.messageId": messageId, "delivery.leaseUntil": null, "delivery.failureCode": null },
    push: { "delivery.attempts": { at: now, by, outcome: "sent", code: null, messageId } },
  });
  await destroyReleaseFile(request._id);
  logRequestAction({ action: "RECORD_REQUEST_DELIVERED", request: sent });
  void notifyResident(sent);
  return { outcome: "sent" };
};

module.exports = { classifySendError, recordFailure, recordSent };
