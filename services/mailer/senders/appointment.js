"use strict";
const logger = require("../../../utils/logger");
const { sendMail, hasCredentials, maskEmail } = require("../mailService");

const CONTACT_LINE = "Questions? Email help@maslogcare.ph or visit your nearest Maslog Barangay Health Center.";
const { BEFORE_YOU_COME } = require("../../../config/visitInstructions");
const CANT_MAKE_IT = "Can't make it? Email help@maslogcare.ph.";
const NOT_YOU =
  "Did not make this change? Contact the Barangay Maslog health center right away so your account can be secured.";
const BOOK_AGAIN = "You can book a new appointment in the MaslogCare app anytime.";

// Staff can also change a visit; only the account holder's own change could be someone else using the account.
const ownChangeCheck = (details) => (details?.changedByResident ? [NOT_YOU, ""] : []);

const describeVisit = (details, noun) => {
  const type = String(details?.appointmentType ?? "").trim();
  return type ? `Your ${type} ${noun}` : `Your MaslogCare ${noun}`;
};

const detailLines = (fullname, details, workerLabel = "Doctor") =>
  [
    ["Patient", details.patientName || fullname],
    ["Appointment type", details.appointmentType],
    ["Date", details.date],
    ["Time", details.time],
    ["Previous schedule", details.previousSlot],
    // A request cancelled before it was given a time has nobody assigned to name.
    [workerLabel, details.doctor || details.worker || (details.date ? "Medical mission team" : null)],
    ["Location", details.location],
    ["Reason", details.declineReason || details.cancelReason],
  ]
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`);

const sendAppointmentEmail = async (label, email, subject, lines) => {
  if (!hasCredentials()) {
    logger.warn(`Email settings missing; ${label} email not sent`, { to: maskEmail(email) });
    return;
  }
  try {
    await sendMail({ to: email, subject, text: lines.join("\n") });
  } catch (err) {
    throw new Error(`Failed to send ${label} email: ${err.message}`);
  }
};

const sendAppointmentConfirmationEmail = (email, fullname = "User", details = {}) =>
  sendAppointmentEmail("appointment confirmation", email, "MaslogCare – Your Appointment is Confirmed", [
    `Hello ${fullname},`,
    "",
    `${describeVisit(details, "appointment")} is confirmed.`,
    "",
    ...detailLines(fullname, details),
    "",
    BEFORE_YOU_COME,
    "",
    CONTACT_LINE,
  ]);

const sendAppointmentRescheduledEmail = (email, fullname = "User", details = {}) =>
  sendAppointmentEmail("appointment rescheduled", email, "MaslogCare – Appointment Rescheduled", [
    `Hello ${fullname},`,
    "",
    `${describeVisit(details, "appointment")} has been rescheduled. Please review the updated details below.`,
    "",
    ...detailLines(fullname, details),
    "",
    ...ownChangeCheck(details),
    CANT_MAKE_IT,
    "",
    CONTACT_LINE,
  ]);

const sendAppointmentCancelledEmail = (email, fullname = "User", details = {}) =>
  sendAppointmentEmail("appointment cancelled", email, "MaslogCare – Appointment Cancelled", [
    `Hello ${fullname},`,
    "",
    `${describeVisit(details, details.date ? "appointment" : "appointment request")} has been cancelled.`,
    "",
    ...detailLines(fullname, details),
    "",
    ...ownChangeCheck(details),
    BOOK_AGAIN,
    "",
    CONTACT_LINE,
  ]);

const sendAppointmentDeclinedEmail = (email, fullname = "User", details = {}) =>
  sendAppointmentEmail("appointment declined", email, "MaslogCare – Appointment Update", [
    `Hello ${fullname},`,
    "",
    `${describeVisit(details, "appointment request")} has been declined.`,
    "",
    ...detailLines(fullname, details),
    "",
    CONTACT_LINE,
  ]);

const sendAppointmentReminderEmail = (email, fullname = "User", details = {}) =>
  sendAppointmentEmail("appointment reminder", email, "MaslogCare – Reminder: Appointment Tomorrow", [
    `Hello ${fullname},`,
    "",
    "This is a reminder that your MaslogCare appointment is tomorrow.",
    "",
    ...detailLines(fullname, details, "Health worker"),
    "",
    BEFORE_YOU_COME,
    "",
    CANT_MAKE_IT,
    "",
    CONTACT_LINE,
  ]);

module.exports = {
  sendAppointmentConfirmationEmail,
  sendAppointmentRescheduledEmail,
  sendAppointmentCancelledEmail,
  sendAppointmentDeclinedEmail,
  sendAppointmentReminderEmail,
};
