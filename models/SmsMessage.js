"use strict";

const mongoose = require("mongoose");

const SMS_TYPES = Object.freeze([
  "appointment_approved",
  "appointment_rescheduled",
  "appointment_cancelled",
  "appointment_reminder",
  "follow_up_scheduled",
  "follow_up_reminder",
]);

// pending: waiting for its send time or a retry. processing: a worker holds it.
// queued: the provider accepted it and has not handed it to the network yet.
// sent: handed to the network. delivered: the handset confirmed (providers that report it).
// failed / undelivered: final. skipped: deliberately not sent. Each step is in System Logs.
const SMS_STATUSES = Object.freeze([
  "pending",
  "processing",
  "queued",
  "sent",
  "delivered",
  "failed",
  "undelivered",
  "skipped",
]);

const SmsMessageSchema = new mongoose.Schema(
  {
    recipient: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    appointment: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment", default: null, index: true },
    medicalRecord: { type: mongoose.Schema.Types.ObjectId, ref: "MedicalRecord", default: null },
    notification: { type: mongoose.Schema.Types.ObjectId, ref: "Notification", default: null },
    type: { type: String, enum: SMS_TYPES, required: true },
    // Read from the account when the text is sent, so a corrected number is used on the next try.
    phone: { type: String, default: "", maxlength: 16 },
    message: { type: String, required: true, maxlength: 480 },
    // The slot the text names, so a reminder or a later try can tell when the visit has since moved.
    slotStart: { type: Date, default: null },
    provider: { type: String, default: "" },
    providerMessageId: { type: String, default: null },
    status: { type: String, enum: SMS_STATUSES, default: "pending" },
    attempts: { type: Number, default: 0, min: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    scheduledAt: { type: Date, default: Date.now },
    sentAt: { type: Date, default: null },
    deliveredAt: { type: Date, default: null },
    statusCheckedAt: { type: Date, default: null },
    errorCode: { type: String, default: null, maxlength: 64 },
    errorMessage: { type: String, default: null, maxlength: 300 },
    // One text per event: a repeated worker pass or a second writer of the same event collapses onto it.
    dedupeKey: { type: String, required: true },
  },
  { timestamps: true }
);

SmsMessageSchema.index({ dedupeKey: 1 }, { unique: true });
SmsMessageSchema.index({ status: 1, nextAttemptAt: 1 });

const SmsMessage = mongoose.model("SmsMessage", SmsMessageSchema, "sms_messages");

module.exports = SmsMessage;
module.exports.SMS_TYPES = SMS_TYPES;
module.exports.SMS_STATUSES = SMS_STATUSES;
