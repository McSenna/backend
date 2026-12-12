"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const {
  cancelAppointmentByResident,
  rescheduleAppointmentByResident,
  getRescheduleOptionsForAppointment,
} = require("../../services/appointment/residentActionService");
const { appointmentForResident } = require("../../services/medicalRecord/residentRecordView");

// The answer carries the appointment with its linked record populated; the resident's
// view rule keeps care team notes and audit fields out of it.
const residentView = (appointment) => (appointment ? appointmentForResident(appointment) : appointment);

exports.cancelAppointment = asyncHandler(async (req, res) => {
  const appointmentId = assertValidObjectId(req.params.id, "appointment");
  const { reason } = req.body || {};

  const result = await cancelAppointmentByResident({
    req,
    appointmentId,
    residentId: req.user.userId,
    reason,
    actorRole: req.user.role,
  });

  return res.json({
    success: true,
    message: result.alreadyCancelled
      ? "Appointment was already cancelled."
      : "Appointment cancelled successfully.",
    appointment: residentView(result.appointment),
  });
});

exports.rescheduleAppointment = asyncHandler(async (req, res) => {
  const appointmentId = assertValidObjectId(req.params.id, "appointment");
  // Mission services send the chosen mission and start; BP checking sends the date and start.
  if (req.user.role === "resident") require("../../services/automaticScheduling/rules").rejectResidentSchedule(req.body, true);
  const { missionScheduleId, slotStart, appointmentDate } = req.body || {};

  const result = await rescheduleAppointmentByResident({
    req,
    appointmentId,
    residentId: req.user.userId,
    missionScheduleId,
    slotStart,
    appointmentDate,
    actorRole: req.user.role,
  });

  return res.json({
    success: true,
    message: "Appointment rescheduled successfully.",
    appointment: residentView(result.appointment),
  });
});

exports.getRescheduleOptions = asyncHandler(async (req, res) => {
  const appointmentId = assertValidObjectId(req.params.id, "appointment");

  const data = await getRescheduleOptionsForAppointment({
    appointmentId,
    residentId: req.user.userId,
    actorRole: req.user.role,
    month: req.query.month,
    date: req.query.date,
  });

  return res.json({
    success: true,
    message: "Reschedule options loaded successfully.",
    ...data,
  });
});
