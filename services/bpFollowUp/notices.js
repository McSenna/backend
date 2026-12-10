"use strict";

// The resident's notices for an automated follow-up, written inside the transaction that books
// or cancels it, so a rolled-back change is never announced. The text names the date, time and
// place only: never the service, the reading or why the visit was booked (CLAUDE.md section 9),
// because it is pushed to the lock screen and may be texted.
const Notification = require("../../models/Notification");
const { BUSINESS_TIME_ZONE } = require("../../utils/businessCalendar");
const { confirmedNoticeKey, formatSlotStartForNotification } = require("../appointment/notifications");
const { visitLabels } = require("../appointment/visitLabels");

const LOCALE = "en-PH";

const whenOf = (slotStart) => {
  const start = new Date(slotStart);
  return {
    date: start.toLocaleDateString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, weekday: "short", year: "numeric", month: "short", day: "numeric" }),
    time: start.toLocaleTimeString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, hour: "numeric", minute: "2-digit" }),
  };
};

const upsertNotice = (dedupeKey, fields, session) =>
  Notification.updateOne({ dedupeKey }, { $setOnInsert: { dedupeKey, ...fields } }, { upsert: true, session });

const recordBookedNotice = ({ appointment, session }) => {
  const { date, time } = whenOf(appointment.slotStart);
  const { location } = visitLabels(appointment);
  return upsertNotice(
    confirmedNoticeKey(appointment),
    {
      recipient: appointment.resident,
      appointment: appointment._id,
      type: "appointment_confirmed",
      title: "Follow-up appointment booked",
      body: `A follow-up appointment was booked for you. Date: ${date}. Time: ${time}. Place: ${location}. You can reschedule or cancel it in the app.`,
      time: formatSlotStartForNotification(appointment.slotStart),
      tone: "info",
    },
    session
  );
};

const recordCancelledNotice = ({ appointment, previousSlotStart, session }) => {
  const { date, time } = whenOf(previousSlotStart);
  return upsertNotice(
    `appointment-cancelled:${appointment._id}`,
    {
      recipient: appointment.resident,
      appointment: appointment._id,
      type: "appointment_cancelled",
      title: "Follow-up appointment cancelled",
      body: `Your follow-up appointment on ${date} at ${time} was cancelled. You can still book a visit in the app.`,
      time: formatSlotStartForNotification(previousSlotStart),
      tone: "info",
      sms: { previousSlotStart, selfService: false },
    },
    session
  );
};

module.exports = { recordBookedNotice, recordCancelledNotice };
