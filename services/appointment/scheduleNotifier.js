"use strict";

const { queueNumberText } = require("../../utils/queueNumberText");
const Appointment = require("../../models/Appointment");
const logger = require("../../utils/logger");
const { processMissionSchedulePriorityQueue } = require("../triageQueue");
const {
  formatAppointmentDetails,
  formatConsultationTypeLabel,
  formatSlotStartForNotification,
  truncateNotificationBody,
  createNotifications,
} = require("./notifications");
const { visitLabels } = require("./visitLabels");
const { doctorOnDutyLabel } = require("../provider/doctorOnDuty");

const loadScheduledAppointment = (appointmentId) =>
  Appointment.findById(appointmentId)
    .populate("resident", "fullname email")
    .populate("assignedBy", "fullname")
    .populate("missionSchedule")
    .lean();

// A mission visit names the mission's doctor on duty; any other visit keeps naming the staff who scheduled it.
const doctorLabelOf = async (populated) =>
  populated.missionSchedule ? doctorOnDutyLabel(populated.missionSchedule) : populated.assignedBy?.fullname ?? null;

const buildScheduleDetails = async (populated) => {
  const doctorLabel = await doctorLabelOf(populated);
  const appointmentTypeLabel = formatConsultationTypeLabel(populated.consultationType);
  const labels = visitLabels(populated, doctorLabel);
  return {
    doctorLabel,
    appointmentTypeLabel,
    details: {
      // A cancelled request that never had a time has no date, place or worker to name.
      ...(populated.slotStart ? formatAppointmentDetails(populated.slotStart, labels.worker, labels.location) : {}),
      appointmentType: appointmentTypeLabel,
      ...(labels.patientName ? { patientName: labels.patientName } : {}),
    },
    timeLabel: formatSlotStartForNotification(populated.slotStart),
  };
};

const reprocessMissionQueue = async (missionScheduleId, { staffId, route, failureMessage }) => {
  try {
    await processMissionSchedulePriorityQueue(missionScheduleId, { staffId });
  } catch (queueError) {
    logger.warn(failureMessage, {
      route,
      errorName: queueError?.name,
      errorMessage: queueError?.message,
    });
  }
};

const sendScheduleEmail = (sendEmail, resident, details, failureMessage) => {
  if (!resident?.email) return;
  void sendEmail(resident.email, resident.fullname, details).catch((emailError) => {
    logger.warn(failureMessage, {
      errorName: emailError?.name,
      errorCode: emailError?.code,
    });
  });
};

const notifyScheduleChange = async ({
  populated,
  fallbackResidentId,
  actorId,
  notification,
  route,
  previousSlotStart = null,
}) => {
  const { doctorLabel, appointmentTypeLabel, details, timeLabel } = await buildScheduleDetails(populated);
  const resident = populated.resident;

  await createNotifications(
    [
      {
        recipient: resident?._id ?? fallbackResidentId,
        appointment: populated._id,
        ...(notification.dedupeKey ? { dedupeKey: notification.dedupeKey(populated) } : {}),
        type: notification.type,
        title: notification.title,
        body: truncateNotificationBody(
          [
            notification.residentBody({ appointmentTypeLabel, details, doctorLabel }),
            populated.queueNumber ? `Queue number: ${queueNumberText(populated.queueNumber)}.` : null,
          ].filter(Boolean).join(" ")
        ),
        time: timeLabel,
        tone: notification.tone,
        sms: { previousSlotStart },
      },
      {
        recipient: actorId,
        appointment: populated._id,
        type: notification.type,
        title: notification.title,
        body: truncateNotificationBody(
          notification.actorBody({ appointmentTypeLabel, residentName: resident?.fullname })
        ),
        time: timeLabel,
        tone: notification.tone,
      },
    ],
    route
  );

  return { resident, details };
};

module.exports = {
  loadScheduledAppointment,
  buildScheduleDetails,
  reprocessMissionQueue,
  sendScheduleEmail,
  notifyScheduleChange,
};
