"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { HTTP_STATUS } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { createUpcoming } = require("../../services/upcoming/create");
const { readOwnService } = require("../../services/upcoming/line");
const { listUpcomingOptions } = require("../../services/upcoming/options");

exports.upcomingOptions = asyncHandler(async (req, res) => {
  const { consultationType, month, date } = req.query;
  const categoryKey = readOwnService(req.user, consultationType);
  const data = await listUpcomingOptions({ user: req.user, categoryKey, month, date });
  return res.json({ success: true, ...data });
});

exports.addUpcoming = asyncHandler(async (req, res) => {
  const { residentId, consultationType, appointmentDate, slotStart, description } = req.body ?? {};
  const appointment = await createUpcoming({ user: req.user, residentId, consultationType, appointmentDate, slotStart, description });

  void createSystemLog({
    req,
    action: "APPOINTMENT_STAFF_BOOKED",
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description: "Staff booked an upcoming appointment",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: { serviceType: appointment.consultationType },
  });

  return res.status(HTTP_STATUS.CREATED).json({
    success: true,
    message: "Appointment booked.",
    appointment: { _id: appointment._id, slotStart: appointment.slotStart, queueNumber: appointment.queueNumber },
  });
});
