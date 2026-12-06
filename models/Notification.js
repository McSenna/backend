"use strict";

const mongoose = require("mongoose");

const NotificationSchema = new mongoose.Schema(
  {
    recipient: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    appointment: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Appointment",
      default: null,
    },
    announcement: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Announcement",
      default: null,
    },
    pushQueued: { type: Boolean, default: false, select: false },
    // SMS outbox flag, like pushQueued. Rows written before SMS existed lack it and are never texted.
    smsQueued: { type: Boolean, default: false, select: false },
    // What only the writer of the notice knows: the slot before the change, and whether the
    // resident made the change themselves (they need no text about their own action).
    sms: {
      type: new mongoose.Schema(
        { previousSlotStart: { type: Date, default: null }, selfService: { type: Boolean, default: false } },
        { _id: false }
      ),
      default: undefined,
      select: false,
    },
    dedupeKey: { type: String, default: undefined },
    immunizationBabyId: { type: mongoose.Schema.Types.ObjectId, ref: "Baby", default: null },
    immunizationReminderId: { type: mongoose.Schema.Types.ObjectId, ref: "ImmunizationReminder", default: null },
    immunizationDetail: { type: mongoose.Schema.Types.Mixed, default: null },
    type: {
      type: String,
      required: true,
      index: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    body: { type: String, required: true, trim: true, maxlength: 1000 },
    time: { type: String, default: "" },
    tone: {
      type: String,
      enum: ["info", "success", "warning"],
      default: "info",
    },

    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date, default: null },
  },
  { timestamps: true }
);

NotificationSchema.index({ pushQueued: 1, createdAt: 1 }, { partialFilterExpression: { pushQueued: false } });
NotificationSchema.index({ smsQueued: 1, createdAt: 1 }, { partialFilterExpression: { smsQueued: false } });
NotificationSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } });
NotificationSchema.index({ recipient: 1, isRead: 1, createdAt: -1 });
NotificationSchema.index({ recipient: 1, createdAt: -1, _id: -1 });

module.exports = mongoose.model("Notification", NotificationSchema);

