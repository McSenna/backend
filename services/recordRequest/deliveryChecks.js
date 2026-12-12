"use strict";

// Everything that must hold before a records PDF is built or emailed. Each
// failure is a code staff see with its next step; none of them sends anything.

const User = require("../../models/User");
const { BLOCKED_STATUSES, resolveUserStatus } = require("../../models/User");
const { attachmentsAllowed } = require("../../config/recordRequests");
const { getMailConfig, hasCredentials } = require("../mailer/config");
const { hasReleaseSecret } = require("./releaseFile");
const { isEmailVerified, normalizeEmail } = require("./accountEmail");

const FAILURE_MESSAGES = Object.freeze({
  ATTACHMENTS_NOT_ALLOWED:
    "Emailing records is turned off on this server. An administrator must set RECORD_EMAIL_ATTACHMENTS=allowed once the health center approves that policy.",
  RELEASE_SECRET_MISSING: "The server has no RECORD_RELEASE_SECRET, so the PDF could not be stored safely. An administrator must set it.",
  EMAIL_TEST_MODE: "Email is in test mode on this server, so nothing was sent.",
  EMAIL_NOT_CONFIGURED: "The email service is not set up on this server, so nothing was sent.",
  EMAIL_NOT_VERIFIED: "The resident's email is no longer verified. Ask them to verify it in the app, then retry.",
  EMAIL_CHANGED: "The resident's email changed after they asked. Deny this request and ask them to send a new one.",
  ACCOUNT_INACTIVE: "The resident's account is not active, so nothing was sent.",
  NO_RECORDS: "No records match this request any more, so nothing was sent.",
  TOO_MANY_RECORDS: "This request covers too many records for one PDF. Deny it and ask for a shorter date range.",
  PDF_TOO_LARGE: "The PDF is too large to email. Deny it and ask for a shorter date range.",
  PREPARE_FAILED: "The PDF could not be prepared. Try again.",
  INTERRUPTED: "Delivery stopped part-way, for example because the server restarted.",
  EMAIL_RATE_LIMITED: "The email service asked us to slow down. Try again in a few minutes.",
  EMAIL_QUOTA_EXCEEDED: "The email service has reached its sending limit. Try again later.",
  EMAIL_AUTH_FAILED: "The email service refused the server's credentials. An administrator must check them.",
  EMAIL_CONFIGURATION_ERROR: "The email service is not set up correctly. An administrator must check the sender settings.",
  EMAIL_RECIPIENT_INVALID: "The email service could not deliver to the resident's address.",
  EMAIL_NETWORK_ERROR: "The email service did not answer in time. It may or may not have accepted the email.",
  EMAIL_UNKNOWN_ERROR: "The email service refused the email. Try again later.",
});

const failureMessage = (code) => (code ? FAILURE_MESSAGES[code] ?? FAILURE_MESSAGES.EMAIL_UNKNOWN_ERROR : null);

/** Server settings: policy, encryption and a real email service. Returns a failure code or null. */
const serverReadiness = () => {
  if (!attachmentsAllowed()) return "ATTACHMENTS_NOT_ALLOWED";
  if (!hasReleaseSecret()) return "RELEASE_SECRET_MISSING";
  const mail = getMailConfig();
  if (!mail.enabled || mail.provider === "mock") return "EMAIL_TEST_MODE";
  if (!hasCredentials()) return "EMAIL_NOT_CONFIGURED";
  return null;
};

/** The resident's account at the moment of sending. Returns { code } or { account }. */
const recipientReadiness = async (request) => {
  const account = await User.findById(request.resident)
    .select("fullname email dateOfBirth emailVerifiedAt emailVerifiedAddress status verified")
    .lean();
  if (!account || BLOCKED_STATUSES.includes(resolveUserStatus(account))) return { code: "ACCOUNT_INACTIVE" };
  if (!isEmailVerified(account)) return { code: "EMAIL_NOT_VERIFIED" };
  if (normalizeEmail(account.email) !== normalizeEmail(request.deliveryEmail)) return { code: "EMAIL_CHANGED" };
  return { account };
};

module.exports = { serverReadiness, recipientReadiness, failureMessage, FAILURE_MESSAGES };
