"use strict";

const {
  sendAppointmentConfirmationEmail,
  sendAppointmentRescheduledEmail,
} = require("../../services/mailer");

const { confirmedNoticeKey } = require("../../services/appointment/notifications");

const doctorOrTeam = (doctorLabel) => doctorLabel || "Medical mission team";

const patientPossessive = (residentName) =>
  residentName ? `${residentName}'s` : "A patient's";

const planMetadata = ({ missionScheduleId, categoryKey, outsideBookingWindow }) => ({
  missionScheduleId,
  categoryKey,
  ...(outsideBookingWindow ? { outsideBookingWindow: true } : {}),
});

const assignPlan = ({ missionScheduleId, categoryKey, outsideBookingWindow }) => ({
  route: "appointments.assign",
  notification: {
    type: "appointment_confirmed",
    title: "Appointment confirmed",
    tone: "success",
    // Same key as the notice an immunization placement writes in its transaction, so the resident gets one.
    dedupeKey: confirmedNoticeKey,
    residentBody: ({ appointmentTypeLabel, details, doctorLabel }) =>
      `Your ${appointmentTypeLabel} appointment is confirmed. Date: ${details.date}. Time: ${details.time}. Doctor: ${doctorOrTeam(doctorLabel)}.`,
    actorBody: ({ appointmentTypeLabel, residentName }) =>
      `${patientPossessive(residentName)} ${appointmentTypeLabel} appointment is confirmed.`,
  },
  sendEmail: sendAppointmentConfirmationEmail,
  emailFailureMessage: "Confirmation email delivery failed",
  queueFailureMessage: "Priority queue reprocess after assign failed",
  log: {
    action: "APPOINTMENT_APPROVED",
    description: "Medical staff approved and scheduled an appointment",
    metadata: planMetadata({ missionScheduleId, categoryKey, outsideBookingWindow }),
  },
});

const reassignPlan = ({ missionScheduleId, categoryKey, outsideBookingWindow }) => ({
  route: "appointments.reassign",
  notification: {
    type: "appointment_rescheduled",
    title: "Appointment rescheduled",
    tone: "warning",
    residentBody: ({ appointmentTypeLabel, details, doctorLabel }) =>
      `Your ${appointmentTypeLabel} appointment has been rescheduled. Date: ${details.date}. Time: ${details.time}. Doctor: ${doctorOrTeam(doctorLabel)}.`,
    actorBody: ({ appointmentTypeLabel, residentName }) =>
      `${patientPossessive(residentName)} ${appointmentTypeLabel} appointment is rescheduled.`,
  },
  sendEmail: sendAppointmentRescheduledEmail,
  emailFailureMessage: "Reschedule email delivery failed",
  queueFailureMessage: "Priority queue reprocess after reassign failed",
  log: {
    action: "APPOINTMENT_RESCHEDULED",
    description: "Medical staff rescheduled an appointment",
    metadata: planMetadata({ missionScheduleId, categoryKey, outsideBookingWindow }),
  },
});

const staffMovePlan = ({ previousSlotStart, slotStart }) => ({
  route: "appointments.reschedule",
  notification: {
    type: "appointment_rescheduled",
    title: "Appointment rescheduled",
    tone: "warning",
    residentBody: ({ appointmentTypeLabel, details }) =>
      `Your ${appointmentTypeLabel} appointment has been rescheduled. Date: ${details.date}. Time: ${details.time}.`,
    actorBody: ({ appointmentTypeLabel, residentName }) =>
      `${patientPossessive(residentName)} ${appointmentTypeLabel} appointment is rescheduled.`,
  },
  sendEmail: sendAppointmentRescheduledEmail,
  emailFailureMessage: "Reschedule email delivery failed",
  log: {
    action: "APPOINTMENT_RESCHEDULED",
    description: "Medical staff rescheduled an appointment",
    metadata: { previousSlotStart, slotStart },
  },
});

module.exports = { assignPlan, reassignPlan, staffMovePlan };
