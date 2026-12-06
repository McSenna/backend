"use strict";

const SmsMessage = require("../../models/SmsMessage");
const logger = require("../../utils/logger");
const { messageFor } = require("./providers/providerError");
const { logSmsStatus } = require("./smsAudit");

// Semaphore sends no delivery callbacks, so texts still waiting at the provider are
// looked up again. A few per pass keeps well inside its request limits.
const CHECK_EVERY_MS = 2 * 60 * 1000;
const STOP_CHECKING_AFTER_MS = 3 * 24 * 60 * 60 * 1000;
const PER_PASS = 10;

const FINAL_CODES = Object.freeze({ failed: "network_failed", undelivered: "network_refunded" });

const updateFor = (status, now) => {
  const update = { status, statusCheckedAt: now };
  if (status === "delivered") update.deliveredAt = now;
  if (FINAL_CODES[status]) {
    update.errorCode = FINAL_CODES[status];
    update.errorMessage = messageFor(FINAL_CODES[status]);
  }
  return update;
};

/** Refreshes the provider status of texts it accepted but has not finished with. */
const refreshStatuses = async (provider, now = new Date()) => {
  const waiting = await SmsMessage.find({
    status: "queued",
    provider: provider.name,
    providerMessageId: { $ne: null },
    sentAt: { $gte: new Date(now.getTime() - STOP_CHECKING_AFTER_MS) },
    statusCheckedAt: { $lte: new Date(now.getTime() - CHECK_EVERY_MS) },
  })
    .sort({ statusCheckedAt: 1 })
    .limit(PER_PASS)
    .lean();
  for (const sms of waiting) {
    try {
      const { status } = await provider.fetchStatus(sms.providerMessageId);
      const update = updateFor(status, now);
      const result = await SmsMessage.updateOne({ _id: sms._id, status: "queued" }, { $set: update });
      // Still with the provider is not a new step; anything else is.
      if (result.modifiedCount === 1 && status !== "queued") await logSmsStatus(status, sms, update);
    } catch (error) {
      await SmsMessage.updateOne({ _id: sms._id }, { $set: { statusCheckedAt: now } });
      logger.warn("SMS status lookup failed", { smsId: String(sms._id), code: error?.code });
    }
  }
};

module.exports = { refreshStatuses };
