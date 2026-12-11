"use strict";

const mongoose = require("mongoose");
const User = require("../../models/User");
const SmsMessage = require("../../models/SmsMessage");

const SMS_ACTION = /^SMS_/;

// Only these keys leave the server, whatever an older entry happens to hold.
const DETAIL_KEYS = [
  "smsId", "type", "status", "phone", "message", "appointmentId", "provider", "providerMessageId",
  "attempts", "errorCode", "errorMessage", "scheduledAt", "nextAttemptAt", "sentAt", "deliveredAt",
];

const smsMetaOf = (log) => (SMS_ACTION.test(String(log.action || "")) ? log.metadata?.sms ?? null : null);

const idsOf = (logs, key) =>
  [...new Set(logs.map((log) => smsMetaOf(log)?.[key]).filter((id) => mongoose.isValidObjectId(id)))];

/**
 * What the SMS entries on one page need from elsewhere, in two queries: the recipient's
 * name and the text's wording. Entries store neither (Section 9 keeps names and message
 * contents out of logs), so both are read as an admin opens the page.
 */
const smsLookups = async (logs) => {
  const recipientIds = idsOf(logs, "recipientId");
  const smsIds = idsOf(logs, "smsId");
  const [users, texts] = await Promise.all([
    recipientIds.length ? User.find({ _id: { $in: recipientIds } }).select("fullname").lean() : [],
    smsIds.length ? SmsMessage.find({ _id: { $in: smsIds } }).select("message").lean() : [],
  ]);
  return {
    names: new Map(users.map((user) => [String(user._id), user.fullname || null])),
    messages: new Map(texts.map((text) => [String(text._id), text.message || null])),
  };
};

/** The SMS part of an entry for the admin's details drawer, or null for every other entry. */
const presentSmsDetails = (log, lookups = null) => {
  const meta = smsMetaOf(log);
  if (!meta) return null;
  const details = Object.fromEntries(DETAIL_KEYS.map((key) => [key, meta[key] ?? null]));
  // Older entries copied the wording; it is always read from the text itself now.
  details.message = lookups?.messages.get(String(meta.smsId)) ?? null;
  details.recipientName = lookups?.names.get(String(meta.recipientId)) ?? null;
  return details;
};

module.exports = { smsLookups, presentSmsDetails };
