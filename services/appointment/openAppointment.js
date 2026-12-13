"use strict";

const Appointment = require("../../models/Appointment");
const { OPEN_STATUSES } = require("../../models/Appointment");
const { getCategory } = require("../../config/consultationCategories");
const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { lockBookingDay } = require("./dayLock");

// A vaccine visit is the child's, only held under the parent's account, so it
// neither blocks the parent nor is blocked (kape, 2026-12-13).
const CHILD_SERVICE = "immunization";

/** The lock every path that creates an appointment for a resident takes. */
const residentBookingLockKey = (residentId) => `resident-booking:${String(residentId)}`;

/**
 * The resident's unfinished appointment, or null. Takes the resident's lock
 * first: inside the caller's transaction, a second booking for the same
 * resident then conflicts here and retries against what the first committed.
 */
const lockAndFindOpenAppointment = async (residentId, session, { excludeId = null } = {}) => {
  await lockBookingDay(residentBookingLockKey(residentId), session);
  return Appointment.findOne({
    resident: residentId,
    consultationType: { $ne: CHILD_SERVICE },
    status: { $in: OPEN_STATUSES },
    ...(excludeId ? { _id: { $ne: excludeId } } : {}),
  })
    .sort({ slotStart: 1, createdAt: 1 })
    .select("consultationType status slotStart")
    .session(session)
    .lean();
};

const formatWhen = (date) => {
  const timeZone = "Asia/Manila";
  const day = date.toLocaleDateString("en-PH", { timeZone, month: "short", day: "numeric" });
  return `${day} at ${date.toLocaleTimeString("en-PH", { timeZone, hour: "numeric", minute: "2-digit" })}`;
};

/** Says which appointment is in the way and what has to happen before another. */
const refusalMessage = ({ consultationType, status, slotStart }, now) => {
  const label = getCategory(consultationType)?.label ?? "health";
  if (status === "processing") {
    return `Your ${label} visit is in progress. You can book again once it is completed.`;
  }
  if (!slotStart) {
    return `You already have a ${label} request waiting for a date and time. You can book again once it is completed or cancelled.`;
  }
  if (slotStart < now) {
    return `Your ${label} appointment on ${formatWhen(slotStart)} is not marked completed. Cancel it from your appointments, or ask the health center to complete it, then book again.`;
  }
  return `You already have a ${label} appointment on ${formatWhen(slotStart)}. You can book again once it is completed or cancelled.`;
};

/** Refuses a new booking while the resident has an unfinished appointment. */
const assertNoOpenAppointment = async ({ residentId, session, now = new Date() }) => {
  const open = await lockAndFindOpenAppointment(residentId, session);
  if (open) throw conflict(refusalMessage(open, now), ERROR_CODES.DUPLICATE_BOOKING);
};

module.exports = { assertNoOpenAppointment, lockAndFindOpenAppointment, residentBookingLockKey };
