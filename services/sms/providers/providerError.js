"use strict";

/**
 * A provider failure the worker can act on. `retryable` failures (network, timeout,
 * provider down, rate limit) are tried again with backoff; the rest stay failed, and
 * System Logs shows an admin the cause to fix (credentials, credits, number).
 */
class SmsProviderError extends Error {
  constructor(code, message, { retryable = false } = {}) {
    super(message);
    this.name = "SmsProviderError";
    this.code = code;
    this.retryable = retryable;
  }
}

// Shown to admins in the System Logs entry for the text, so each says what happened and what to do.
const ERROR_MESSAGES = Object.freeze({
  invalid_phone: "The account has no valid Philippine mobile number. Update the number on the resident's profile so later texts reach them.",
  account_inactive: "The resident's account is inactive or removed, so no text was sent.",
  invalid_number: "The SMS provider rejected the mobile number. Check the number on the resident's profile so later texts reach them.",
  invalid_credentials: "The SMS provider refused the API key. Check SMS_API_KEY on the server.",
  invalid_sender: "The SMS provider refused the sender name. Check SMS_SENDER_NAME matches an approved sender name.",
  insufficient_credits: "The SMS account is out of credits. Top up the account.",
  rate_limited: "The SMS provider asked us to slow down. The text will be tried again shortly.",
  provider_unavailable: "The SMS provider did not respond. The text will be tried again shortly.",
  network_error: "The server could not reach the SMS provider. The text will be tried again shortly.",
  timeout: "The SMS provider took too long to answer. The text will be tried again shortly.",
  rejected: "The SMS provider rejected the text.",
  not_configured: "SMS sending is not set up on the server. Set SMS_PROVIDER, SMS_API_KEY and SMS_SENDER_NAME.",
  unknown_outcome: "The server stopped while sending, so it is not known whether this text went out. Ask the resident whether it arrived.",
  network_failed: "The mobile network could not deliver the text.",
  network_refunded: "The mobile network could not deliver the text, and the credit was refunded.",
  retries_exhausted: "The text could not be sent after several tries because the SMS provider could not be reached. Check the provider.",
  sending_off: "SMS sending was turned off (dry run), so this text was recorded but not sent.",
  appointment_changed: "The appointment changed or was closed before this text went out, so it was not sent.",
  sms_opted_out: "The resident turned appointment text messages off, so this text was not sent.",
  reminders_off: "The resident turned immunization reminders off, so this reminder was not sent.",
});

const messageFor = (code) => ERROR_MESSAGES[code] ?? ERROR_MESSAGES.rejected;

module.exports = { SmsProviderError, messageFor, ERROR_MESSAGES };
