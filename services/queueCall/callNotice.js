"use strict";

const Notification = require("../../models/Notification");
const { getCategory } = require("../../config/consultationCategories");

/** A visit is called in once, so one notice per visit, however many times a call is retried. */
const calledNoticeKey = (appointmentId) => `appointment-called:${appointmentId}`;

/**
 * Written inside the calling transaction: the notice exists exactly when the call
 * committed. The upsert on the unique key makes a repeated write a no-op.
 * The push text is fixed in services/notification/pushContent.js and names no service.
 */
const recordCallNotice = ({ appointment, session }) => {
  const dedupeKey = calledNoticeKey(appointment._id);
  const service = getCategory(appointment.consultationType)?.label ?? "appointment";
  return Notification.updateOne(
    { dedupeKey },
    {
      $setOnInsert: {
        dedupeKey,
        recipient: appointment.resident,
        appointment: appointment._id,
        type: "appointment_called",
        title: "It is your turn",
        body: `You are being called in for your ${service} visit. Please go in now.`,
        time: "",
        tone: "info",
      },
    },
    { upsert: true, session }
  );
};

module.exports = { calledNoticeKey, recordCallNotice };
