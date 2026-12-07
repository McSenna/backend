"use strict";

const Appointment = require("../../models/Appointment");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { assignSlot, reassignSlot } = require("../../services/appointment/schedulingService");
const { announceScheduleChange } = require("../../services/appointment/scheduleFlow");
const { assignPlan, reassignPlan } = require("./schedulePlans");

const scheduleHandler = ({ apply, buildPlan, message }) =>
  asyncHandler(async (req, res) => {
    const appointmentId = assertValidObjectId(req.params.id, "appointment");
    const { missionScheduleId, categoryKey } = req.body;
    // The slot before the change, so the resident's reschedule text can name both.
    const before = await Appointment.findById(appointmentId).select("slotStart").lean();

    const appointment = await apply({
      appointmentId,
      payload: req.body,
      staffId: req.user.userId,
      actor: req.user,
    });

    const populated = await announceScheduleChange({
      req,
      appointment,
      missionScheduleId,
      plan: buildPlan({ missionScheduleId, categoryKey }),
      previousSlotStart: before?.slotStart ?? null,
    });

    return res.json({ success: true, message, appointment: populated });
  });

exports.assignAppointment = scheduleHandler({
  apply: assignSlot,
  buildPlan: assignPlan,
  message: "Appointment confirmed and scheduled",
});

exports.reassignAppointment = scheduleHandler({
  apply: reassignSlot,
  buildPlan: reassignPlan,
  message: "Appointment rescheduled",
});
