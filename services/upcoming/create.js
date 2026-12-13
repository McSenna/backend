"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const User = require("../../models/User");
const { getCategory, isQueuedService } = require("../../config/consultationCategories");
const { HEALTH_CENTER_NAME } = require("../../config/healthCenter");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { priorityOf } = require("../../utils/priorityQueue");
const { lockBookingDay, withBookingDayLock } = require("../appointment/dayLock");
const { lockAndFindOpenAppointment } = require("../appointment/openAppointment");
const { identityFor } = require("../automaticScheduling/identity");
const { notice } = require("../automaticScheduling/notice");
const { dayLockKey } = require("../immunization/weeklyBooking");
const { addDays, dayKeyOf, weeklySlotKey } = require("../immunization/weeklyCalendar");
const { parseDateParam } = require("../regularSchedule/availability");
const { readOwnService } = require("./line");
const { describeDays } = require("./openDays");

const MINUTE_MS = 60 * 1000;
const NOT_OPEN = "That time was just booked or is not open. Please pick another time.";

const openRefusal = ({ consultationType }) =>
  `This resident already has an unfinished ${getCategory(consultationType)?.label ?? "health"} appointment. Reschedule, complete or decline it before booking another.`;

const readRequest = ({ user, residentId, consultationType, appointmentDate, slotStart, description }) => {
  const categoryKey = readOwnService(user, consultationType);
  const reason = typeof description === "string" ? description.trim().slice(0, 500) : "";
  if (!reason) throw badRequest("Write the reason for the visit.", ERROR_CODES.MISSING_FIELDS);
  if (!appointmentDate || !slotStart) throw badRequest("Choose a date and time.", ERROR_CODES.MISSING_FIELDS);
  const start = new Date(slotStart);
  if (Number.isNaN(start.getTime())) throw badRequest("The selected time is not a valid time.", ERROR_CODES.VALIDATION_ERROR);
  return { categoryKey, reason, start, dayStart: parseDateParam(appointmentDate), residentId: assertValidObjectId(residentId, "resident") };
};

/** The same locks the other paths take for this kind of visit, so a time is handed out once. */
const lockDay = async ({ categoryKey, dayStart, staffId, session }) => {
  if (!isQueuedService(categoryKey)) return lockBookingDay(dayLockKey(categoryKey, dayStart), session);
  await lockBookingDay(`provider:${staffId}:${dayKeyOf(dayStart)}`, session);
  return MissionSchedule.updateMany({ date: { $gte: dayStart, $lt: addDays(dayStart, 1) } }, { $inc: { bookingVersion: 1 } }, { session, timestamps: false });
};

const visitFields = ({ categoryKey, slot, resident, staffId, now }) => {
  const { ageYears, group } = priorityOf(resident.dateOfBirth, now);
  return {
    status: "confirmed",
    slotStart: slot.start,
    slotEnd: new Date(slot.start.getTime() + slot.durationMinutes * MINUTE_MS),
    missionSchedule: slot.missionId,
    immunizationSlotKey: isQueuedService(categoryKey) ? null : weeklySlotKey(categoryKey, slot.start),
    assignedCategoryKey: categoryKey,
    assignedDurationMinutes: slot.durationMinutes,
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

/**
 * Books a registered resident into an open time on a later day. A request they
 * were still waiting on for the same service is used up.
 */
const createUpcoming = async ({ user, now = new Date(), ...body }) => {
  const request = readRequest({ user, ...body });
  const { categoryKey, dayStart } = request;
  const resident = await User.findOne({ _id: request.residentId, role: "resident", status: { $in: ["approved", "active"] } })
    .select("dateOfBirth")
    .lean();
  if (!resident) throw notFound("Resident not found.", ERROR_CODES.USER_NOT_FOUND);
  const { subjectKey } = await identityFor({ resident: resident._id }, null);

  return withBookingDayLock(`care:${subjectKey}`, async (session) => {
    const key = { resident: resident._id, consultationType: categoryKey };
    const waiting = await Appointment.findOne({ ...key, status: "pending" }).session(session);
    const open = await lockAndFindOpenAppointment(resident._id, session, { excludeId: waiting?._id });
    if (open) throw conflict(openRefusal(open), ERROR_CODES.DUPLICATE_BOOKING);

    await lockDay({ categoryKey, dayStart, staffId: user.userId, session });
    const { days } = await describeDays({ categoryKey, staffId: user.userId, days: [dayStart], now, session });
    const slot = days[0].open.find((candidate) => candidate.start.getTime() === request.start.getTime());
    if (!slot) throw conflict(NOT_OPEN, ERROR_CODES.SLOT_UNAVAILABLE);

    const row = waiting ?? new Appointment(key);
    row.set(visitFields({ categoryKey, slot, resident, staffId: user.userId, now }));
    // A request the system raised stays its own kind, so its care plan can still close it.
    if (!waiting?.source?.startsWith("auto_")) row.source = "staff_booked";
    row.description = request.reason;
    row.statusHistory.push({ status: "confirmed", timestamp: now, changedBy: user.userId, note: "Booked by staff" });
    await row.save({ session, validateModifiedOnly: true });
    await notice(row, "appointment_confirmed", session, row.slotStart.toISOString());
    return row;
  });
};

module.exports = { createUpcoming };
