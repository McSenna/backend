"use strict";

// Time-based upkeep, run before request reads and by the optional worker:
// - a delivery that stopped mid-way (crash) is released: "preparing" becomes
//   failed (nothing was sent), "sending" becomes uncertain (it may have been);
// - a request waiting on the resident too long, or approved but not sent within
//   the release window, expires and its prepared file is destroyed.

const RecordRequest = require("../../models/RecordRequest");
const { STATUSES: S, DELIVERY_STATES: D, timing } = require("../../config/recordRequests");
const { moveRequest } = require("./statusRules");
const { destroyReleaseFile } = require("./releaseFile");
const { recordFailure } = require("./deliveryOutcome");
const { logRequestAction, notifyResident } = require("./requestEffects");
const logger = require("../../utils/logger");

const BATCH = 50;

const releaseStaleLeases = async (now) => {
  const stale = await RecordRequest.find({
    "delivery.state": { $in: [D.PREPARING, D.SENDING] },
    "delivery.leaseUntil": { $lt: now },
  }).limit(BATCH);
  for (const request of stale) {
    await recordFailure(request, "INTERRUPTED", null, request.delivery.state === D.SENDING ? "uncertain" : "failed");
  }
};

const expire = async (request, now) => {
  try {
    const expired = await moveRequest({
      id: request._id,
      from: request.status,
      to: S.EXPIRED,
      actor: null,
      actorRole: "system",
      // Never under an email that may be on its way.
      match: { "delivery.state": { $ne: D.SENDING } },
      now,
    });
    await destroyReleaseFile(request._id);
    logRequestAction({ action: "RECORD_REQUEST_EXPIRED", request: expired });
    void notifyResident(expired);
  } catch {
    // Someone else moved it first; the next sweep sees its new status.
  }
};

const expireOverdue = async (now) => {
  const { releaseWindowMs, moreInfoWindowMs } = timing();
  const overdue = await RecordRequest.find({
    $or: [
      { status: S.MORE_INFO_NEEDED, infoRequestedAt: { $lt: new Date(now.getTime() - moreInfoWindowMs) } },
      { status: { $in: [S.APPROVED, S.READY_FOR_DELIVERY] }, approvedAt: { $lt: new Date(now.getTime() - releaseWindowMs) } },
    ],
  })
    .select("_id status")
    .limit(BATCH)
    .lean();
  for (const request of overdue) await expire(request, now);
};

const runMaintenance = async (now = new Date()) => {
  try {
    await releaseStaleLeases(now);
    await expireOverdue(now);
  } catch (error) {
    logger.error("Records request upkeep failed", { errorName: error?.name });
  }
};

/**
 * Optional background worker (RECORD_DELIVERY_WORKER=on): upkeep, plus delivery
 * of approved requests that were never attempted (the server stopped right after
 * an approval). Failed deliveries are left for staff to retry. Off by default
 * because local development shares the production database.
 */
const startRecordRequestWorker = () => {
  if (String(process.env.RECORD_DELIVERY_WORKER || "").toLowerCase() !== "on") return null;
  const interval = Math.max(15000, Number(process.env.RECORD_DELIVERY_INTERVAL_MS) || 60000);
  const { deliverRequest } = require("./deliveryService");
  const tick = async () => {
    await runMaintenance();
    const waiting = await RecordRequest.find({ status: S.APPROVED, "delivery.state": D.NONE }).select("_id").limit(10).lean();
    for (const request of waiting) await deliverRequest(request._id).catch(() => null);
  };
  const timer = setInterval(() => void tick().catch(() => null), interval);
  timer.unref?.();
  logger.info("Records request worker started");
  return timer;
};

module.exports = { runMaintenance, startRecordRequestWorker };
