"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { HTTP_STATUS } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { autoCallAfter } = require("../../services/queueCall/autoCall");
const { createWalkIn } = require("../../services/walkIn/create");
const { searchWalkInResidents } = require("../../services/walkIn/search");

exports.addWalkIn = asyncHandler(async (req, res) => {
  const { residentId, consultationType, description, level } = req.body ?? {};
  const appointment = await createWalkIn({ user: req.user, residentId, consultationType, description, level: level ?? null });

  void createSystemLog({
    req,
    action: "APPOINTMENT_WALK_IN_ADDED",
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description: "Staff added a walk-in to today's line",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: { serviceType: appointment.consultationType, level: appointment.callPriority, queueNumber: appointment.queueNumber },
  });
  // As a check-in does: a room left free on a started line takes the next patient.
  await autoCallAfter({ visit: appointment, trigger: "check_in" });

  return res.status(HTTP_STATUS.CREATED).json({
    success: true,
    message: "Walk-in added to today's line.",
    appointment: { _id: appointment._id, queueNumber: appointment.queueNumber },
  });
});

// A POST, so a resident's name never appears in an address or a request log.
exports.findWalkInResidents = asyncHandler(async (req, res) => {
  const residents = await searchWalkInResidents(req.body?.search);
  return res.json({ success: true, residents });
});
