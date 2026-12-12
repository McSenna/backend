"use strict";

const Appointment = require("../../models/Appointment");
const { conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { todayBounds } = require("../../utils/dateWindow");
const { WAITING_STATUSES, isCheckedInFor } = require("./callOrder");

const CLOSED_MESSAGES = Object.freeze({
  pending: "This request has no date and time yet. You can check in on the day of your visit.",
  cancelled: "This appointment was cancelled, so there is nothing to check in to.",
  declined: "This appointment was declined, so there is nothing to check in to.",
  processing: "You have already been called in. Please go in now.",
  completed: "This visit is already completed.",
});

/** Why a visit that is not open for check-in cannot be checked in, as the resident should read it. */
const refusalFor = (row, bounds) => {
  const closed = CLOSED_MESSAGES[row.status];
  if (closed) return conflict(closed, ERROR_CODES.INVALID_STATUS_TRANSITION);
  const slot = row.slotStart ? new Date(row.slotStart).getTime() : NaN;
  if (slot >= bounds.end.getTime()) {
    return conflict("Check-in opens on the day of your visit. Check in when you arrive at the health center.", ERROR_CODES.CHECK_IN_CLOSED);
  }
  return conflict("This visit's day has passed, so it can no longer be checked in. Book a new visit if you still need one.", ERROR_CODES.CHECK_IN_CLOSED);
};

/**
 * The resident checks in for a visit booked today. One conditional write: a double
 * tap or a retry finds the check-in already there and changes nothing.
 */
const checkInVisit = async ({ appointmentId, residentId, now = new Date() }) => {
  const bounds = todayBounds(now);
  const updated = await Appointment.findOneAndUpdate(
    {
      _id: appointmentId,
      resident: residentId,
      status: { $in: WAITING_STATUSES },
      slotStart: { $gte: bounds.start, $lt: bounds.end },
      $or: [{ checkedInAt: null }, { checkedInAt: { $lt: bounds.start } }],
    },
    { $set: { checkedInAt: now } },
    { returnDocument: "after" }
  ).lean();
  if (updated) return { appointment: updated, alreadyCheckedIn: false };

  // Owner-scoped, so another resident's visit reads as not found, never as a refusal.
  const row = await Appointment.findOne({ _id: appointmentId, resident: residentId }).lean();
  if (!row) throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  const waitingOrCalled = WAITING_STATUSES.includes(row.status) || row.status === "processing";
  if (waitingOrCalled && isCheckedInFor(row, bounds)) return { appointment: row, alreadyCheckedIn: true };
  throw refusalFor(row, bounds);
};

module.exports = { checkInVisit };
