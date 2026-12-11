"use strict";

const { createSystemLog } = require("../systemLogService");

// What each step of a text is called in System Logs, and the sentence its entry carries.
const TYPE_LABELS = Object.freeze({
  appointment_approved: "Appointment approved",
  appointment_rescheduled: "Appointment rescheduled",
  appointment_cancelled: "Appointment cancelled",
  appointment_reminder: "Appointment reminder",
  follow_up_scheduled: "Follow-up set",
  follow_up_reminder: "Follow-up reminder",
});

const STEP_TEXT = Object.freeze({
  SMS_QUEUED: "text written and waiting to send",
  SMS_ACCEPTED: "text accepted by the SMS provider",
  SMS_SENT: "text handed to the mobile network",
  SMS_DELIVERED: "text delivered to the phone",
  SMS_RETRY_SCHEDULED: "text could not be sent yet and will be tried again",
  SMS_FAILED: "text was not sent",
  SMS_SKIPPED: "text was held back and not sent",
});

// Each status a text settles into is one log step. "pending" after a send means a retry
// was scheduled; "processing" is never settled into, so it has no step.
const ACTION_FOR_STATUS = Object.freeze({
  pending: "SMS_RETRY_SCHEDULED",
  queued: "SMS_ACCEPTED",
  sent: "SMS_SENT",
  delivered: "SMS_DELIVERED",
  failed: "SMS_FAILED",
  undelivered: "SMS_FAILED",
  skipped: "SMS_SKIPPED",
});

/** "+63 917 *** 4567": enough to spot a wrong number without storing the whole of it in a log. */
const maskPhone = (phone) => {
  const digits = String(phone || "");
  if (!/^\+639\d{9}$/.test(digits)) return null;
  return `+63 ${digits.slice(3, 6)} *** ${digits.slice(-4)}`;
};

const iso = (value) => (value ? new Date(value).toISOString() : null);
const idOf = (value) => (value ? String(value._id ?? value) : null);

/**
 * The details an admin needs to follow one text. Section 9 keeps names, visit reasons and
 * record IDs out of logs: the recipient is an account id (named only when an admin reads
 * the entry) and the number is masked. The wording is not copied either; the drawer reads
 * it from the text's own record when an admin opens the entry.
 */
const detailsOf = (sms, extra) => ({
  smsId: idOf(sms._id),
  type: sms.type,
  status: extra.status ?? sms.status,
  recipientId: idOf(sms.recipient),
  phone: maskPhone(extra.phone ?? sms.phone),
  appointmentId: idOf(sms.appointment),
  provider: extra.provider ?? (sms.provider || null),
  providerMessageId: extra.providerMessageId ?? sms.providerMessageId ?? null,
  attempts: sms.attempts ?? 0,
  errorCode: extra.errorCode !== undefined ? extra.errorCode : sms.errorCode ?? null,
  errorMessage: extra.errorMessage !== undefined ? extra.errorMessage : sms.errorMessage ?? null,
  scheduledAt: iso(sms.scheduledAt),
  nextAttemptAt: iso(extra.nextAttemptAt),
  sentAt: iso(extra.sentAt ?? sms.sentAt),
  deliveredAt: iso(extra.deliveredAt ?? sms.deliveredAt),
});

/**
 * Writes one step of a text to System Logs. Never throws and never holds up sending:
 * createSystemLog already swallows its own failures.
 */
const logSmsStep = (action, sms, extra = {}) => {
  const label = TYPE_LABELS[sms.type] ?? "Appointment";
  return createSystemLog({
    action,
    role: "system",
    user: { _id: null, role: "system" },
    success: action !== "SMS_FAILED",
    description: `${label} ${STEP_TEXT[action] ?? "text updated"}`,
    resource: "SmsMessage",
    resourceId: idOf(sms._id),
    metadata: { sms: detailsOf(sms, extra) },
  });
};

/** Logs the step a text's new status stands for. */
const logSmsStatus = (status, sms, extra = {}) => {
  const action = ACTION_FOR_STATUS[status];
  return action ? logSmsStep(action, sms, { ...extra, status }) : null;
};

module.exports = { logSmsStep, logSmsStatus, maskPhone, TYPE_LABELS };
