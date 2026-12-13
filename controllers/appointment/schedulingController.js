"use strict";

const Appointment = require("../../models/Appointment");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { assignSlot, reassignSlot } = require("../../services/appointment/schedulingService");
const { announceScheduleChange } = require("../../services/appointment/scheduleFlow");
const { assignPlan, reassignPlan, staffMovePlan } = require("./schedulePlans");
const { rescheduleByStaff, staffRescheduleOptions } = require("../../services/staffQueue/reschedule");
const { isQueuedService } = require("../../config/consultationCategories");
const { bookingWindowOf, isWindowExempt } = require("../../services/bookingWindow/window");
const { dayKeyOfDate } = require("../../services/holiday/holidayRules");

/** True when staff booked a resident's doctor request into a month not open yet. */
const isOverride = (appointment) =>
  isQueuedService(appointment.consultationType) &&
  !isWindowExempt(appointment) &&
  Boolean(appointment.slotStart) &&
  dayKeyOfDate(appointment.slotStart) > bookingWindowOf().openThrough;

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
      plan: buildPlan({ missionScheduleId, categoryKey, outsideBookingWindow: isOverride(appointment) }),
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

/** A midwife or BHW moving a prenatal or BP visit they run. */
exports.rescheduleVisit = asyncHandler(async (req, res) => {
  const { appointmentDate, slotStart, expected } = req.body || {};
  const { appointment, previousSlotStart } = await rescheduleByStaff({
    appointmentId: assertValidObjectId(req.params.id, "appointment"),
    actor: req.user,
    appointmentDate,
    slotStart,
    expected,
  });
  const populated = await announceScheduleChange({
    req,
    appointment,
    plan: staffMovePlan({ previousSlotStart, slotStart: appointment.slotStart }),
    previousSlotStart,
  });
  return res.json({ success: true, message: "Appointment rescheduled", appointment: populated });
});

exports.visitRescheduleOptions = asyncHandler(async (req, res) => {
  const data = await staffRescheduleOptions({
    appointmentId: assertValidObjectId(req.params.id, "appointment"),
    actor: req.user,
    month: req.query.month,
    date: req.query.date,
  });
  return res.json({ success: true, message: "Reschedule options loaded successfully.", ...data });
});
