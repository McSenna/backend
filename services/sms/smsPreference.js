"use strict";

const mongoose = require("mongoose");
const User = require("../../models/User");
const { createSystemLog } = require("../systemLogService");
const { badRequest, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

/** Missing reads as on: accounts made before the switch existed keep their texts. */
const isSmsEnabled = (user) => user?.smsNotificationsEnabled !== false;

/**
 * Turns a resident's appointment text messages on or off. Only residents receive texts,
 * so only resident accounts take the switch. A change takes effect at once: the SMS
 * worker checks it again right before every send, including texts already queued.
 * The audit entry names the account by id only, like the SMS entries themselves.
 */
const changeSmsPreference = async ({ req, residentId, enabled }) => {
  if (typeof enabled !== "boolean") {
    throw badRequest("Say whether appointment text messages should be on or off.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (!mongoose.isValidObjectId(residentId)) throw notFound("Resident account not found.", ERROR_CODES.USER_NOT_FOUND);
  const before = await User.findOneAndUpdate(
    { _id: residentId, role: "resident" },
    { $set: { smsNotificationsEnabled: enabled } },
    { returnDocument: "before" }
  )
    .select("smsNotificationsEnabled")
    .lean();
  if (!before) throw notFound("Resident account not found.", ERROR_CODES.USER_NOT_FOUND);
  const changed = isSmsEnabled(before) !== enabled;
  if (changed) {
    const self = String(req.user.userId) === String(residentId);
    const state = enabled ? "on" : "off";
    await createSystemLog({
      req,
      action: "USER_SMS_PREFERENCE_CHANGED",
      role: req.user.role,
      description: self
        ? `A resident turned their appointment text messages ${state}`
        : `An admin turned a resident's appointment text messages ${state}`,
      resource: "User",
      resourceId: String(residentId),
      metadata: { smsNotificationsEnabled: enabled, changedBy: self ? "resident" : "admin" },
    });
  }
  return { smsNotificationsEnabled: enabled, changed };
};

module.exports = { isSmsEnabled, changeSmsPreference };
