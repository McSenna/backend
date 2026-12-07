"use strict";

const logger = require("../../utils/logger");
const { sendAppointmentCancelledEmail, sendAppointmentRescheduledEmail } = require("../mailer");
const { formatAppointmentDetails } = require("../appointment/notifications");
const {
  loadScheduledAppointment,
  buildScheduleDetails,
  sendScheduleEmail,
} = require("../appointment/scheduleNotifier");
const { getCategory } = require("../../config/consultationCategories");

// Named as the in-app notice for the same change names it ("BP Checking", not "Bp Checking").
const changeDetails = async (appointment, slotStart) => {
  const { details } = await buildScheduleDetails({ ...appointment, slotStart });
  return { ...details, appointmentType: getCategory(appointment.consultationType)?.label ?? details.appointmentType };
};

const sameMoment = (first, second) =>
  Boolean(first && second) && new Date(first).getTime() === new Date(second).getTime();

const slotLabel = (slotStart) => {
  const { date, time } = formatAppointmentDetails(slotStart);
  return `${date} at ${time}`;
};

// An admin can act through the resident endpoints, so the actor is not always the account holder.
const isOwnChange = (appointment, actorId) => String(appointment.resident?._id) === String(actorId);

// The change is already saved and the in-app notice written, so a lost email is logged, never thrown.
const sendSafely = async (label, work) => {
  try {
    await work();
  } catch (error) {
    logger.warn(`${label} email was not sent`, { errorName: error?.name, errorCode: error?.code });
  }
};

/** Emails the account holder the new date and time of a visit that moved. */
const emailRescheduled = ({ appointmentId, previousSlotStart, actorId }) =>
  sendSafely("Reschedule", async () => {
    const appointment = await loadScheduledAppointment(appointmentId);
    // A repeated request for the time it already has moved nothing, so there is nothing new to tell.
    if (!appointment?.slotStart || sameMoment(appointment.slotStart, previousSlotStart)) return;

    sendScheduleEmail(
      sendAppointmentRescheduledEmail,
      appointment.resident,
      {
        ...(await changeDetails(appointment, appointment.slotStart)),
        ...(previousSlotStart ? { previousSlot: slotLabel(previousSlotStart) } : {}),
        changedByResident: isOwnChange(appointment, actorId),
      },
      "Reschedule email delivery failed"
    );
  });

/** Emails the account holder that a visit was cancelled, naming the time it held, if any. */
const emailCancelled = ({ appointmentId, previousSlotStart, actorId }) =>
  sendSafely("Cancellation", async () => {
    const appointment = await loadScheduledAppointment(appointmentId);
    if (appointment?.status !== "cancelled") return;

    sendScheduleEmail(
      sendAppointmentCancelledEmail,
      appointment.resident,
      {
        // The cancellation cleared the slot, so the details name the time it held.
        ...(await changeDetails(appointment, previousSlotStart ?? null)),
        ...(appointment.cancelReason ? { cancelReason: appointment.cancelReason } : {}),
        changedByResident: isOwnChange(appointment, actorId),
      },
      "Cancellation email delivery failed"
    );
  });

module.exports = { emailRescheduled, emailCancelled };
