"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { forbidden, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { isIntakeService, mayReadIntake } = require("../../services/provider/intakeAccess");

/** One doctor visit's reason and notes, for the doctor on duty or an admin. Every read is logged. */
exports.readIntake = asyncHandler(async (req, res) => {
  const id = assertValidObjectId(req.params.id, "appointment");
  const visit = await Appointment.findById(id).select("consultationType description additionalNotes missionSchedule").lean();
  if (!visit || !isIntakeService(visit.consultationType)) {
    throw notFound("This visit has no intake summary.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  }

  const mission = visit.missionSchedule ? await MissionSchedule.findById(visit.missionSchedule).select("providers").lean() : null;
  if (!mayReadIntake(req.user, mission)) {
    throw forbidden("Only the doctor on duty for this mission can read this intake summary.");
  }

  await createSystemLog({
    req,
    action: "RECORD_VIEWED",
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description: "Intake summary viewed",
    resource: "Appointment",
    resourceId: String(visit._id),
    metadata: { serviceType: visit.consultationType, part: "intake" },
  });

  res.set("Cache-Control", "no-store");
  return res.json({
    success: true,
    message: "Intake summary loaded.",
    intake: { appointmentId: String(visit._id), reason: visit.description ?? "", notes: visit.additionalNotes ?? "" },
  });
});
