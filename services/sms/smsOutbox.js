"use strict";

const Notification = require("../../models/Notification");
const Appointment = require("../../models/Appointment");
const { queueSmsMessages } = require("./smsQueue");

// In-app appointment notices that also go out by SMS. A staff decline of a booked
// visit is a cancellation to the resident; a declined request has no slot and gets
// the "not approved" wording.
const SMS_TYPE_OF = Object.freeze({
  appointment_confirmed: "appointment_approved",
  appointment_rescheduled: "appointment_rescheduled",
  appointment_cancelled: "appointment_cancelled",
  appointment_declined: "appointment_cancelled",
});

// A notice older than this when the worker first sees it (the worker was off, or SMS
// was just turned on) is not texted: a late "confirmed" text could arrive after the visit.
const STALE_AFTER_MS = 30 * 60 * 1000;
const BATCH = 200;
const MAX_BATCHES = 10;

const scheduleFor = (type, notice, appointment) => {
  const previousSlotStart = notice.sms?.previousSlotStart ?? null;
  if (type === "appointment_cancelled") return { slotStart: previousSlotStart ?? appointment.slotStart ?? null };
  return { slotStart: appointment.slotStart ?? null, previousSlotStart };
};

const entryFor = (notice, appointment, now) => {
  const type = SMS_TYPE_OF[notice.type];
  // Staff copies of a notice go to staff; only the patient's own notice becomes a text.
  if (!appointment || String(appointment.resident) !== String(notice.recipient)) return null;
  if (notice.sms?.selfService) return null;
  const values = scheduleFor(type, notice, appointment);
  // Nothing to tell without a time, except that a request was not approved.
  if (!values.slotStart && type !== "appointment_cancelled") return null;
  return {
    dedupeKey: `notification:${notice._id}`,
    type,
    recipient: notice.recipient,
    appointment: appointment._id,
    notification: notice._id,
    slotStart: values.slotStart,
    values,
    now,
  };
};

const enqueueBatch = async (now) => {
  const notices = await Notification.find({ smsQueued: false })
    .sort({ createdAt: 1 })
    .limit(BATCH)
    .select({ _id: 1, recipient: 1, appointment: 1, type: 1, sms: 1 })
    .lean();
  if (!notices.length) return 0;
  const appointments = await Appointment.find({ _id: { $in: notices.map((notice) => notice.appointment) } })
    .select("resident slotStart")
    .lean();
  const byId = new Map(appointments.map((appointment) => [String(appointment._id), appointment]));
  const entries = notices.map((notice) => entryFor(notice, byId.get(String(notice.appointment)), now)).filter(Boolean);
  await queueSmsMessages(entries);
  // Marked only after the texts exist, so a crash in between queues them again instead of losing them.
  await Notification.updateMany({ _id: { $in: notices.map((notice) => notice._id) } }, { $set: { smsQueued: true } });
  return notices.length;
};

/** Turns new appointment notices into queued texts. Everything else is marked as seen in bulk. */
const enqueueFromNotifications = async (now = new Date()) => {
  await Notification.updateMany(
    {
      smsQueued: false,
      $or: [
        { type: { $nin: Object.keys(SMS_TYPE_OF) } },
        { appointment: null },
        { createdAt: { $lt: new Date(now.getTime() - STALE_AFTER_MS) } },
      ],
    },
    { $set: { smsQueued: true } }
  );
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    if ((await enqueueBatch(now)) < BATCH) return;
  }
};

module.exports = { enqueueFromNotifications, SMS_TYPE_OF };
