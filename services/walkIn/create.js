"use strict";

const Appointment = require("../../models/Appointment");
const User = require("../../models/User");
const { getCategory, getQueueRole, resolveDurationMinutes } = require("../../config/consultationCategories");
const { HEALTH_CENTER_NAME } = require("../../config/healthCenter");
const { conflict, badRequest, forbidden, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { todayBounds } = require("../../utils/dateWindow");
const { priorityOf } = require("../../utils/priorityQueue");
const { parseServiceKey } = require("../appointment/bookingRequest");
const { withBookingDayLock } = require("../appointment/dayLock");
const { identityFor } = require("../automaticScheduling/identity");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");
const { applyMark, readLevel } = require("../queueCall/priority");
const { lockAndFindOpenAppointment } = require("../appointment/openAppointment");
const { notice } = require("../automaticScheduling/notice");

const HAS_A_VISIT = ["confirmed", "rescheduled", "processing", "completed"];
const DUPLICATE = "This resident already has a visit today for that service. Use the existing one.";

/** The visit's fields for someone standing at the desk now. */
const arrivalFields = ({ categoryKey, resident, staffId, now }) => {
  const start = new Date(now);
  start.setSeconds(0, 0);
  const minutes = resolveDurationMinutes(categoryKey);
  const { ageYears, group } = priorityOf(resident.dateOfBirth, now);
  return {
    status: "confirmed",
    source: "walk_in",
    slotStart: start,
    slotEnd: new Date(start.getTime() + minutes * 60 * 1000),
    assignedCategoryKey: categoryKey,
    assignedDurationMinutes: minutes,
    checkedInAt: now,
    scheduledProvider: staffId,
    assignedBy: staffId,
    assignedAt: now,
    approvedAt: now,
    ageTier: group,
    prioritySortKey: group,
    ageAtSubmission: ageYears,
    location: HEALTH_CENTER_NAME,
    schedulingIssue: null,
  };
};

const openRefusal = ({ consultationType }) =>
  `This resident already has an unfinished ${getCategory(consultationType)?.label ?? "health"} appointment. Reschedule, complete or decline it before adding a walk-in.`;

const readRequest = ({ user, residentId, consultationType, description, level }) => {
  const categoryKey = parseServiceKey(consultationType);
  if (categoryKey === "immunization") {
    throw badRequest("Immunization visits come from the vaccine schedule and cannot be added as a walk-in.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (getQueueRole(categoryKey) !== normalizeRole(user)) {
    throw forbidden("You can only add walk-ins to your own service line.");
  }
  const reason = typeof description === "string" ? description.trim().slice(0, 500) : "";
  if (!reason) throw badRequest("Write the reason for the visit.", ERROR_CODES.MISSING_FIELDS);
  return { categoryKey, reason, level: readLevel(level), residentId: assertValidObjectId(residentId, "resident") };
};

/**
 * Adds a registered resident to today's line, checked in. A request they were
 * still waiting on for the same service is used up rather than left to be
 * placed again. It takes no mission time.
 */
const createWalkIn = async ({ user, residentId, consultationType, description, level = null, now = new Date() }) => {
  const request = readRequest({ user, residentId, consultationType, description, level });
  const resident = await User.findOne({ _id: request.residentId, role: "resident", status: { $in: ["approved", "active"] } })
    .select("dateOfBirth")
    .lean();
  if (!resident) throw notFound("Resident not found.", ERROR_CODES.USER_NOT_FOUND);
  const identity = await identityFor({ resident: resident._id }, null);
  const { start, end } = todayBounds(now);

  return withBookingDayLock(`care:${identity.subjectKey}`, async (session) => {
    const key = { resident: resident._id, consultationType: request.categoryKey };
    const today = await Appointment.exists({ ...key, status: { $in: HAS_A_VISIT }, slotStart: { $gte: start, $lt: end } }).session(session);
    if (today) throw conflict(DUPLICATE, "DUPLICATE_BOOKING");

    const waiting = await Appointment.findOne({ ...key, status: "pending" }).session(session);
    const open = await lockAndFindOpenAppointment(resident._id, session, { excludeId: waiting?._id });
    if (open) throw conflict(openRefusal(open), ERROR_CODES.DUPLICATE_BOOKING);
    const row = waiting ?? new Appointment(key);
    row.set(arrivalFields({ categoryKey: request.categoryKey, resident, staffId: user.userId, now }));
    row.description = request.reason;
    applyMark(row, request.level, { now });
    row.statusHistory.push({ status: "confirmed", timestamp: now, changedBy: user.userId, note: "Walk-in added by staff" });
    await row.save({ session, validateModifiedOnly: true });
    await notice(row, "appointment_confirmed", session, "walk-in");
    return row;
  });
};

module.exports = { createWalkIn };
