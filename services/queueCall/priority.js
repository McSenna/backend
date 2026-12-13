"use strict";

const Appointment = require("../../models/Appointment");
const { getQueueRole } = require("../../config/consultationCategories");
const { badRequest, conflict, forbidden, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { todayBounds } = require("../../utils/dateWindow");
const { withBookingDayLock } = require("../appointment/dayLock");
const { dayKeyOf } = require("../immunization/weeklyCalendar");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");
const { WAITING_STATUSES, isCheckedInFor } = require("./callOrder");
const { lineKeyOf } = require("./lineCall");

const LEVELS = Object.freeze([null, "priority", "emergency"]);

const readLevel = (level) => {
  if (!LEVELS.includes(level)) {
    throw badRequest("Choose priority, emergency, or remove the mark.", ERROR_CODES.VALIDATION_ERROR);
  }
  return level;
};

/**
 * Writes the mark on a visit of today. An emergency is a patient staff can see,
 * so it also checks them in. The mark holds for that day only.
 */
const applyMark = (row, level, { now }) => {
  row.callPriority = level;
  row.callPriorityDay = level ? dayKeyOf(new Date(row.slotStart)) : null;
  if (level === "emergency" && !isCheckedInFor(row, todayBounds(now))) row.checkedInAt = now;
};

/**
 * A clinical worker moves a patient of their own line up, or back. It never
 * interrupts the patient already in the room.
 */
const setCallPriority = async ({ appointmentId, user, level, now = new Date() }) => {
  const wanted = readLevel(level);
  const found = await Appointment.findById(appointmentId).select("consultationType").lean();
  if (!found) throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  const role = getQueueRole(found.consultationType);
  if (normalizeRole(user) !== role) throw forbidden("You can only mark patients in your own service line.");
  const bounds = todayBounds(now);

  return withBookingDayLock(lineKeyOf(role, bounds), async (session) => {
    const row = await Appointment.findById(appointmentId).session(session);
    const today = row?.slotStart && row.slotStart >= bounds.start && row.slotStart < bounds.end;
    if (!today || !WAITING_STATUSES.includes(row.status)) {
      throw conflict("Only a visit waiting today can be marked.", ERROR_CODES.INVALID_STATUS_TRANSITION);
    }
    applyMark(row, wanted, { now });
    await row.save({ session, validateModifiedOnly: true });
    return row;
  });
};

module.exports = { setCallPriority, applyMark, readLevel };
