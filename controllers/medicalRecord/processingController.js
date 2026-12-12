"use strict";

const Appointment = require("../../models/Appointment");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { assertMayComplete } = require("../../services/medicalRecord/serviceOwnership");
const { callVisit } = require("../../services/queueCall/lineCall");

exports.startProcessing = asyncHandler(async (req, res) => {
  const id = assertValidObjectId(req.params.id, "appointment");

  const existing = await Appointment.findById(id).select("consultationType").lean();
  if (!existing) {
    throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  }

  assertMayComplete(req.user, existing.consultationType);

  // Checked in today, room free, and under the line's lock (services/queueCall/lineCall.js).
  const { appointment, alreadyCalled } = await callVisit({ appointmentId: id, actorId: req.user.userId });

  if (alreadyCalled) {
    return res.json({
      success: true,
      message: "This appointment is already being served.",
      appointment,
    });
  }

  void createSystemLog({
    req,
    action: "APPOINTMENT_PROCESSING",
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description: "Health worker called a checked-in patient in",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: { serviceType: appointment.consultationType },
  });

  return res.json({
    success: true,
    message: "Appointment is now being served.",
    appointment,
  });
});
