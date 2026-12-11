"use strict";

const { canManageResidentWebAccess } = require("../../config/residentWebAccessAdmin");
const { describeAccountAccess } = require("../residentWebAccess");
const { resolveRequestPlatform } = require("../platformService");
const { isSmsEnabled } = require("../sms/smsPreference");

const buildUserResponse = (user, policy = null) => ({
  _id: user._id,
  fullname: user.fullname,
  email: user.email,
  role: user.role,
  verified: user.verified,
  dateOfBirth: user.dateOfBirth,
  gender: user.gender,
  firstName: user.firstName || "",
  middleName: user.middleName || "",
  surname: user.surname || "",
  suffix: user.suffix || "",
  civilStatus: user.civilStatus || "",
  address: user.address,
  addressDetails: user.addressDetails ?? null,
  phone: user.phone || "",
  avatarUrl: user.profilePhoto || null,
  platformAccess: describeAccountAccess(user, policy),
  // Only residents are texted; staff accounts read null so no switch is shown for them.
  smsNotificationsEnabled: user.role === "resident" ? isSmsEnabled(user) : null,
  // Only decides which controls the app shows. The API checks the permission itself on every request.
  permissions: { manageResidentWebAccess: canManageResidentWebAccess(user) },
});

const platformOf = (req) => (req.clientPlatform || resolveRequestPlatform(req)).platform;

module.exports = { buildUserResponse, platformOf };
