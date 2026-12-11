"use strict";

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { changeSmsPreference } = require("../services/sms/smsPreference");

const reply = (res, result) => {
  res.set("Cache-Control", "no-store");
  return res.status(HTTP_STATUS.OK).json({ success: true, ...result });
};

/** A resident turns their own appointment text messages on or off. */
exports.setMySmsPreference = asyncHandler(async (req, res) =>
  reply(res, await changeSmsPreference({ req, residentId: req.user.userId, enabled: req.body?.enabled }))
);

/** An admin does it for a resident who asked in person or by phone. */
exports.setResidentSmsPreference = asyncHandler(async (req, res) =>
  reply(res, await changeSmsPreference({ req, residentId: req.params.id, enabled: req.body?.enabled }))
);
