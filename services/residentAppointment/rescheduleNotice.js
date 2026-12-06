"use strict";

/**
 * In-app notices for a moved appointment: the resident, and the staff member who placed it, if any.
 * `sms` tells the SMS outbox the old slot, and that a resident who moved their own visit needs no text.
 */
const buildRescheduleNotifications = ({ appointment, serviceLabel, labels, staffId, previousSlotStart = null, actorRole }) => {
  const when = `${labels.date} at ${labels.time}`;

  return [
    {
      recipient: appointment.resident,
      appointment: appointment._id,
      type: "appointment_rescheduled",
      title: "Appointment Rescheduled",
      body: `Your ${serviceLabel} appointment has been rescheduled to ${when}.`,
      time: labels.time,
      tone: "info",
      sms: { previousSlotStart, selfService: actorRole !== "admin" },
    },
    staffId
      ? {
          recipient: staffId,
          appointment: appointment._id,
          type: "appointment_rescheduled",
          title: "Appointment Rescheduled by Resident",
          body: `A ${serviceLabel} appointment you scheduled was moved by the resident to ${when}.`,
          time: labels.time,
          tone: "info",
        }
      : null,
  ];
};

module.exports = { buildRescheduleNotifications };
