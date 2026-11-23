"use strict";

const Notification = require("../../models/Notification");
const { BEFORE_YOU_COME } = require("../../config/visitInstructions");
const { BUSINESS_TIME_ZONE } = require("../../utils/businessCalendar");
const { confirmedNoticeKey, formatSlotStartForNotification } = require("../appointment/notifications");
const { visitLabels } = require("../appointment/visitLabels");
const { positionsOn } = require("./appointmentPlan");
const { todayManila } = require("./calendar");

const LOCALE = "en-PH";

/**
 * The visit's place in the Thursday line: positions are handed out first come,
 * first served in 10-minute steps, so the Nth start of the day is number N.
 */
const queueNumberOf = (slotStart) => {
  const start = new Date(slotStart);
  if (Number.isNaN(start.getTime())) return null;
  const index = positionsOn(todayManila(start)).findIndex((position) => position.getTime() === start.getTime());
  return index === -1 ? null : index + 1;
};

const confirmationBody = (appointment) => {
  const start = new Date(appointment.slotStart);
  const date = start.toLocaleDateString(LOCALE, {
    timeZone: BUSINESS_TIME_ZONE, weekday: "short", year: "numeric", month: "short", day: "numeric",
  });
  const time = start.toLocaleTimeString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, hour: "numeric", minute: "2-digit" });
  const queueNumber = queueNumberOf(start);
  const { location } = visitLabels(appointment);
  return [
    "Your immunization appointment is confirmed.",
    `Date: ${date}.`,
    `Time: ${time}.`,
    queueNumber ? `Queue number: ${queueNumber}.` : null,
    `Place: ${location}.`,
    BEFORE_YOU_COME,
  ].filter(Boolean).join(" ");
};

/**
 * Writes the confirmation for a newly placed immunization visit inside the
 * transaction that placed it. Taking the visit and its place in the line is one
 * step, so the parent gets one notice. It is written only if the placement
 * commits, and the push worker sends it within seconds, long before the visit.
 */
const recordImmunizationConfirmation = ({ appointment, recipientId, session }) => {
  const dedupeKey = confirmedNoticeKey(appointment);
  return Notification.updateOne(
    { dedupeKey },
    {
      $setOnInsert: {
        dedupeKey,
        recipient: recipientId,
        appointment: appointment._id,
        type: "appointment_confirmed",
        title: "Immunization appointment confirmed",
        body: confirmationBody(appointment),
        time: formatSlotStartForNotification(appointment.slotStart),
        tone: "success",
      },
    },
    { upsert: true, session }
  );
};

module.exports = { queueNumberOf, recordImmunizationConfirmation };
