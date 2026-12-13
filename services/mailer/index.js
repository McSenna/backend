"use strict";

const {
  hasCredentials,
  isEmailEnabled,
  getMailConfig,
  verifyTransport,
  maskEmail,
} = require("./config");

const { sendMail } = require("./mailService");
const { EmailServiceError, EmailErrorCode, classifyBrevoResponse, classifyBrevoFailure } = require("./errors");

const {
  sendOTPEmail,
  sendNotificationEmail,
  sendWelcomeEmail,
  sendAppointmentConfirmationEmail,
  sendAppointmentRescheduledEmail,
  sendAppointmentCancelledEmail,
  sendAppointmentDeclinedEmail,
  sendAppointmentReminderEmail,
  sendPasswordResetEmail,
  sendPasswordResetCodeEmail,
  sendPasswordChangedEmail,
  sendRecordsCopyEmail,
  maskEmailAddress,
} = {
  ...require("./senders/otp"),
  ...require("./senders/notification"),
  ...require("./senders/welcome"),
  ...require("./senders/appointment"),
  ...require("./senders/passwordReset"),
  ...require("./senders/recordRequest"),
};

module.exports = {
  sendMail,
  hasCredentials,
  isEmailEnabled,
  getMailConfig,
  verifyTransport,
  maskEmail,
  maskEmailAddress,
  EmailServiceError,
  EmailErrorCode,
  classifyBrevoResponse,
  classifyBrevoFailure,

  sendOTPEmail,
  sendNotificationEmail,
  sendWelcomeEmail,
  sendAppointmentConfirmationEmail,
  sendAppointmentRescheduledEmail,
  sendAppointmentCancelledEmail,
  sendAppointmentDeclinedEmail,
  sendAppointmentReminderEmail,
  sendPasswordResetEmail,
  sendPasswordResetCodeEmail,
  sendPasswordChangedEmail,
  sendRecordsCopyEmail,
};
