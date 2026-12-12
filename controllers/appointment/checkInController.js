"use strict";

const Appointment = require("../../models/Appointment");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { createSystemLog } = require("../../services/systemLogService");
const { appointmentForResident } = require("../../services/medicalRecord/residentRecordView");
const { checkInVisit } = require("../../services/queueCall/checkIn");
const { autoCallAfter } = require("../../services/queueCall/autoCall");
const { setCallPriority } = require("../../services/queueCall/priority");

/**
 * The resident checks in on the visit day. Staff cannot: checking in is the
 * patient's own "I am here", and only a checked-in patient is ever called.
 */
exports.checkInAppointment = asyncHandler(async (req, res) => {
  const appointmentId = assertValidObjectId(req.params.id, "appointment");
  const { appointment, alreadyCheckedIn } = await checkInVisit({ appointmentId, residentId: req.user.userId });

  if (!alreadyCheckedIn) {
    void createSystemLog({
      req,
      action: "APPOINTMENT_CHECKED_IN",
      user: { _id: req.user.userId, role: req.user.role },
      role: req.user.role,
      description: "Resident checked in for a visit",
      resource: "Appointment",
      resourceId: String(appointment._id),
      metadata: { serviceType: appointment.consultationType },
    });
    // A room left free with nobody checked in takes this patient as soon as they arrive.
    await autoCallAfter({ visit: appointment, trigger: "check_in" });
  }

  const current = await Appointment.findById(appointment._id).lean();
  return res.json({
    success: true,
    message: alreadyCheckedIn ? "You are already checked in." : "You are checked in.",
    appointment: appointmentForResident(current ?? appointment),
  });
});

exports.setAppointmentPriority = asyncHandler(async (req, res) => {
  const appointmentId = assertValidObjectId(req.params.id, "appointment");
  const appointment = await setCallPriority({ appointmentId, user: req.user, level: req.body?.level ?? null });

  void createSystemLog({
    req,
    action: "APPOINTMENT_PRIORITY_CHANGED",
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description: appointment.callPriority ? "Staff marked a waiting visit to be called sooner" : "Staff removed a call mark",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: { level: appointment.callPriority, serviceType: appointment.consultationType },
  });
  // A room left free takes the next patient, the newly marked one first.
  await autoCallAfter({ visit: appointment, trigger: "check_in" });

  return res.json({ success: true, message: "Call order updated.", appointment: { _id: appointment._id, callPriority: appointment.callPriority } });
});
