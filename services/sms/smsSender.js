"use strict";

const SmsMessage = require("../../models/SmsMessage");
const User = require("../../models/User");
const logger = require("../../utils/logger");
const { toE164PhMobile } = require("../../utils/validation/identityValidators");
const { SmsProviderError, messageFor } = require("./providers/providerError");
const { isStillCurrent, optOutReason } = require("./smsEligibility");
const { logSmsStatus, logSmsStep } = require("./smsAudit");

const MAX_ATTEMPTS = 5;
// Longer than the provider's 15-second timeout. A text still "processing" after this
// lost its worker mid-send; whether it went out is unknown, so it is never resent blindly.
const LEASE_MS = 2 * 60 * 1000;

/** 1, 2, 4, 8 minutes (capped at an hour), with jitter so retries do not land together. */
const backoffMs = (attempts) => Math.min(60, 2 ** Math.max(0, attempts - 1)) * 60 * 1000 + Math.floor(Math.random() * 5000);

/**
 * Records the outcome of a held text and logs it as one System Logs step. A text the
 * abandoned-send sweep already closed is not ours any more, so nothing is logged for it.
 */
const settle = async (job, update) => {
  const result = await SmsMessage.updateOne({ _id: job._id, status: "processing" }, { $set: update });
  if (result.modifiedCount === 1) await logSmsStatus(update.status, job, update);
  return result;
};

const fail = (job, code, now, extra = {}) =>
  settle(job, { status: "failed", errorCode: code, errorMessage: messageFor(code), nextAttemptAt: now, ...extra });

const claimNext = (now) =>
  SmsMessage.findOneAndUpdate(
    { status: "pending", nextAttemptAt: { $lte: now } },
    { $set: { status: "processing", nextAttemptAt: new Date(now.getTime() + LEASE_MS) }, $inc: { attempts: 1 } },
    { sort: { nextAttemptAt: 1 }, returnDocument: "after" }
  ).lean();

/** Closes texts whose worker stopped mid-send, one by one so each gets its own log entry. */
const releaseAbandoned = async (now) => {
  const abandoned = await SmsMessage.find({ status: "processing", nextAttemptAt: { $lte: now } }).lean();
  const update = { status: "failed", errorCode: "unknown_outcome", errorMessage: messageFor("unknown_outcome") };
  for (const job of abandoned) {
    const result = await SmsMessage.updateOne({ _id: job._id, status: "processing", nextAttemptAt: job.nextAttemptAt }, { $set: update });
    if (result.modifiedCount === 1) await logSmsStep("SMS_FAILED", job, update);
  }
};

/** The number to text, or why there is none: inactive account, opted out (skipped), or a bad number. */
const recipientPhone = async (job) => {
  const user = await User.findById(job.recipient)
    .select("phone status verified smsNotificationsEnabled immunizationRemindersEnabled")
    .lean();
  if (!user || User.BLOCKED_STATUSES.includes(User.resolveUserStatus(user))) return { phone: "", code: "account_inactive" };
  const optOut = await optOutReason(job, user);
  if (optOut) return { phone: "", code: optOut, skip: true };
  const phone = toE164PhMobile(user.phone);
  return phone ? { phone, code: null } : { phone: "", code: "invalid_phone" };
};

const handleSendError = async (job, error, now, phone) => {
  const known = error instanceof SmsProviderError;
  const code = known ? error.code : "network_error";
  const retryable = known ? error.retryable : true;
  logger.warn("SMS send attempt failed", { smsId: String(job._id), code, attempts: job.attempts });
  if (retryable && job.attempts < MAX_ATTEMPTS) {
    return settle(job, { phone, status: "pending", errorCode: code, errorMessage: messageFor(code), nextAttemptAt: new Date(now.getTime() + backoffMs(job.attempts)) });
  }
  return settle(job, {
    phone, status: "failed", errorCode: code, nextAttemptAt: now,
    errorMessage: messageFor(retryable ? "retries_exhausted" : code),
  });
};

/** Sends one claimed text, or records exactly why it was not sent. */
const deliver = async (job, { mode, provider, providerError, now }) => {
  if (!(await isStillCurrent(job))) {
    return settle(job, { status: "skipped", errorCode: "appointment_changed", errorMessage: messageFor("appointment_changed") });
  }
  const { phone, code, skip } = await recipientPhone(job);
  if (code && skip) return settle(job, { status: "skipped", errorCode: code, errorMessage: messageFor(code) });
  if (code) return fail(job, code, now);
  if (mode !== "live") {
    return settle(job, { phone, status: "skipped", errorCode: "sending_off", errorMessage: messageFor("sending_off") });
  }
  if (!provider) return fail(job, providerError?.code || "not_configured", now, { phone });
  try {
    const result = await provider.send({ phone, message: job.message });
    const rejected = result.status === "failed" || result.status === "undelivered";
    await settle(job, {
      phone, provider: provider.name, providerMessageId: result.providerMessageId, status: result.status,
      sentAt: now, statusCheckedAt: now, errorCode: rejected ? "network_failed" : null,
      errorMessage: rejected ? messageFor("network_failed") : null,
      ...(result.status === "delivered" ? { deliveredAt: now } : {}),
    });
    logger.info("SMS handed to provider", { smsId: String(job._id), status: result.status });
  } catch (error) {
    await handleSendError(job, error, now, phone);
  }
};

module.exports = { claimNext, deliver, releaseAbandoned, MAX_ATTEMPTS, LEASE_MS };
