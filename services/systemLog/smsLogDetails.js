"use strict";

const mongoose = require("mongoose");
const User = require("../../models/User");

const SMS_ACTION = /^SMS_/;

// Only these keys leave the server, whatever an older entry happens to hold.
const DETAIL_KEYS = [
  "smsId", "type", "status", "phone", "message", "appointmentId", "provider", "providerMessageId",
  "attempts", "errorCode", "errorMessage", "scheduledAt", "nextAttemptAt", "sentAt", "deliveredAt",
];

const smsMetaOf = (log) => (SMS_ACTION.test(String(log.action || "")) ? log.metadata?.sms ?? null : null);

/**
 * Names the recipients of the SMS entries on one page, in one query. The entry stores an
 * account id only (Section 9 keeps names out of logs), so the name is looked up as it is read.
 */
const smsRecipientNames = async (logs) => {
  const ids = [...new Set(logs.map((log) => smsMetaOf(log)?.recipientId).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return new Map();
  const users = await User.find({ _id: { $in: ids } }).select("fullname").lean();
  return new Map(users.map((user) => [String(user._id), user.fullname || null]));
};

/** The SMS part of an entry for the admin's details drawer, or null for every other entry. */
const presentSmsDetails = (log, recipientNames = new Map()) => {
  const meta = smsMetaOf(log);
  if (!meta) return null;
  const details = Object.fromEntries(DETAIL_KEYS.map((key) => [key, meta[key] ?? null]));
  details.recipientName = recipientNames.get(String(meta.recipientId)) ?? null;
  return details;
};

module.exports = { smsRecipientNames, presentSmsDetails };
