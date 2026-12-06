"use strict";

const SmsMessage = require("../../models/SmsMessage");
const { smsConfig } = require("../../config/sms");
const { buildSmsText } = require("./smsContent");
const { logSmsStep } = require("./smsAudit");

const upsertedIdsOf = (result) => Object.values(result?.upsertedIds ?? {});

/** Logs only the texts this call wrote; a copy another worker wrote first is its to log. */
const logQueued = async (ids) => {
  if (!ids.length) return;
  const written = await SmsMessage.find({ _id: { $in: ids } }).lean();
  await Promise.all(written.map((sms) => logSmsStep("SMS_QUEUED", sms)));
};

/**
 * Upserts texts by their dedupe key, so a repeated worker pass, a second server or a
 * retried event finds the first copy and never writes (or sends) another.
 */
const queueSmsMessages = async (entries) => {
  if (!entries.length) return;
  const provider = smsConfig().provider;
  const operations = entries.map(({ dedupeKey, type, recipient, appointment = null, medicalRecord = null, notification = null, slotStart = null, values, now }) => ({
    updateOne: {
      filter: { dedupeKey },
      update: {
        $setOnInsert: {
          dedupeKey, type, recipient, appointment, medicalRecord, notification, slotStart, provider,
          message: buildSmsText(type, { ...values, now }),
          status: "pending", attempts: 0, scheduledAt: now, nextAttemptAt: now,
        },
      },
      upsert: true,
    },
  }));
  let result;
  try {
    result = await SmsMessage.bulkWrite(operations, { ordered: false });
  } catch (error) {
    // Another worker wrote the same key first; the unique index kept one copy.
    if (error.code !== 11000) throw error;
    result = error.result;
  }
  await logQueued(upsertedIdsOf(result));
};

module.exports = { queueSmsMessages };
