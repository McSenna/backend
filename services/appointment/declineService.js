"use strict";

const { pushStatusHistory } = require("../../models/Appointment");
const { conflict, badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { loadAppointmentOrFail } = require("./lookup");
const { assertRunsService } = require("./serviceOwnership");
const { assertUnchanged } = require("./expectedState");

const DECLINABLE_STATUSES = ["pending", "confirmed", "rescheduled"];

const readReason = (reason) => {
  const text = typeof reason === "string" ? reason.trim().slice(0, 1000) : "";
  if (!text) throw badRequest("Write a short reason before declining.", ERROR_CODES.MISSING_FIELDS);
  return text;
};

const declineAppointment = async ({ appointmentId, reason, actorId, actor, expected }) => {
  const snapshot = await loadAppointmentOrFail(appointmentId);
  const identity=await require('../automaticScheduling/identity').identityFor(snapshot);
  return require('./dayLock').withBookingDayLock(`care:${identity.subjectKey}`,async(session)=>{
  const appointment=await require('../../models/Appointment').findById(appointmentId).session(session);
  assertRunsService(actor, appointment.consultationType);

  if (appointment.status === "declined") {
    return { appointment, alreadyDeclined: true };
  }
  if (appointment.consultationType === "immunization") {
    throw badRequest("A vaccine visit follows the baby's vaccine schedule and cannot be declined.", ERROR_CODES.VALIDATION_ERROR);
  }
  const declineReason = readReason(reason);
  assertUnchanged(appointment, expected);
  if (!DECLINABLE_STATUSES.includes(appointment.status)) {
    throw conflict(
      `An appointment that is ${appointment.status} can no longer be declined.`,
      ERROR_CODES.INVALID_STATUS_TRANSITION
    );
  }

  const previousSlotStart = appointment.slotStart;
  const freedMissionScheduleId = appointment.missionSchedule;
  const assignedBy = appointment.assignedBy;

  appointment.status = "declined";
  appointment.automationActiveKey = undefined;
  pushStatusHistory(appointment, "declined", actorId);
  appointment.declineReason = declineReason;
  appointment.missionSchedule = null;
  appointment.slotStart = null;
  appointment.slotEnd = null;
  appointment.assignedCategoryKey = null;
  appointment.assignedDurationMinutes = null;
  appointment.immunizationSlotKey = null;
  appointment.schedulingHistory.push({fromStart:previousSlotStart,reason:declineReason,actor:actorId,at:new Date()});
  if(appointment.immunizationBabyId)await require('../../models/Baby').updateOne({_id:appointment.immunizationBabyId},{$inc:{revision:1}},{session});
  await appointment.save({session});

  return {
    appointment,
    alreadyDeclined: false,
    previousSlotStart,
    freedMissionScheduleId,
    assignedBy,
  };
  });
};

module.exports = { declineAppointment };
