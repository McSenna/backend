"use strict";

const Appointment = require("../../models/Appointment");
const { HEALTH_CENTER_NAME } = require("../../config/healthCenter");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertNoSameDayBooking } = require("../appointment/bookingCommit");
const { withBookingDayLock, lockBookingDay } = require("../appointment/dayLock");
const { assertUnchanged } = require("../appointment/expectedState");
const { loadAppointmentOrFail } = require("../appointment/lookup");
const { assertRunsService } = require("../appointment/serviceOwnership");
const { identityFor } = require("../automaticScheduling/identity");
const { availableProviders, providerAt } = require("../automaticScheduling/providers");
const { assertNotHoliday } = require("../holiday/holidayStore");
const { dayLockKey } = require("../immunization/weeklyBooking");
const { dayKeyOf, endOfPosition } = require("../immunization/weeklyCalendar");
const { listRegularOptions } = require("../regularSchedule/availability");
const { assertStillOpen, slotFields } = require("../regularSchedule/booking");
const { parseRegularStart } = require("../regularSchedule/request");

// Visits on the health center's own calendar. Doctor visits move between mission
// slots (reassign), and vaccine visits follow the baby's schedule.
const CALENDAR_SERVICES = Object.freeze(["bp_checking", "prenatal"]);
const MOVABLE_STATUSES = Object.freeze(["confirmed", "rescheduled"]);
const STAFF_NOTE = "Rescheduled by staff";

const assertStaffCanMove = (appointment, actor) => {
  assertRunsService(actor, appointment.consultationType);
  if (!CALENDAR_SERVICES.includes(appointment.consultationType)) {
    throw badRequest(
      appointment.consultationType === "immunization"
        ? "Vaccine visit dates come from the baby's vaccine schedule."
        : "Move this visit to another medical mission slot.",
      ERROR_CODES.VALIDATION_ERROR
    );
  }
  if (!MOVABLE_STATUSES.includes(appointment.status)) {
    throw conflict(`Only a booked visit can be moved. This one is ${appointment.status}.`, ERROR_CODES.INVALID_STATUS_TRANSITION);
  }
};

/** Someone on this service who is free for the whole visit; their day is locked first. */
const freeProvider = async ({ categoryKey, dayKey, start, end, appointmentId, session }) => {
  const providers = await availableProviders(categoryKey, dayKey, session);
  const ordered = [...providers].sort((a, b) => String(a._id).localeCompare(String(b._id)));
  for (const provider of ordered) await lockBookingDay(`provider:${provider._id}:${dayKey}`, session);
  const free = await providerAt(providers, start, end, session, appointmentId);
  if (!free) throw conflict("Nobody on this service is free at that time. Choose another time.", ERROR_CODES.SLOT_UNAVAILABLE);
  return free;
};

const commitMove = ({ appointment, subjectKey, actor, dayStart, start, expected, now }) =>
  withBookingDayLock(`care:${subjectKey}`, async (session) => {
    const row = await Appointment.findById(appointment._id).session(session);
    if (!row) throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
    assertStaffCanMove(row, actor);
    assertUnchanged(row, expected);
    if (row.slotStart && row.slotStart.getTime() === start.getTime()) {
      throw conflict("The visit is already at that time. Choose a different time.", ERROR_CODES.SLOT_UNAVAILABLE);
    }

    const categoryKey = row.consultationType;
    const excludeAppointmentId = String(row._id);
    await assertNotHoliday(dayStart, session);
    await lockBookingDay(dayLockKey(categoryKey, dayStart), session);
    await assertNoSameDayBooking({ residentId: row.resident, categoryKey, slotStartDate: start, session, excludeAppointmentId: row._id });
    await assertStillOpen({ categoryKey, dayStart, start, session, excludeAppointmentId });
    const scheduledProvider = await freeProvider({
      categoryKey, dayKey: dayKeyOf(dayStart), start, end: endOfPosition(categoryKey, start), appointmentId: row._id, session,
    });

    const previousSlotStart = row.slotStart;
    const move = { fromStart: previousSlotStart, fromEnd: row.slotEnd };
    row.set({
      ...slotFields(categoryKey, start),
      status: "rescheduled",
      scheduledProvider,
      assignedBy: actor.userId,
      assignedAt: now,
      approvedAt: row.approvedAt ?? now,
      schedulingIssue: null,
      location: HEALTH_CENTER_NAME,
    });
    row.schedulingHistory.push({ ...move, toStart: row.slotStart, toEnd: row.slotEnd, reason: STAFF_NOTE, actor: actor.userId, at: now });
    // Written directly: a second move keeps the same status and must still be recorded.
    row.statusHistory.push({ status: "rescheduled", timestamp: now, changedBy: actor.userId, note: STAFF_NOTE });
    await row.save({ session, validateModifiedOnly: true });
    return { appointment: row, previousSlotStart };
  });

/** Moves a prenatal or BP visit to the date and start the staff member chose. */
const rescheduleByStaff = async ({ appointmentId, actor, appointmentDate, slotStart, expected, now = new Date() }) => {
  const appointment = await loadAppointmentOrFail(appointmentId);
  assertStaffCanMove(appointment, actor);
  const { dayStart, slotStartDate } = parseRegularStart(appointment.consultationType, { appointmentDate, slotStart }, now);
  const { subjectKey } = await identityFor({ resident: appointment.resident }, null);
  return commitMove({ appointment, subjectKey, actor, dayStart, start: slotStartDate, expected, now });
};

/** The service's calendar for a visit being moved; its own time counts as free. */
const staffRescheduleOptions = async ({ appointmentId, actor, month = null, date = null }) => {
  const appointment = await loadAppointmentOrFail(appointmentId);
  assertStaffCanMove(appointment, actor);
  const options = await listRegularOptions(appointment.consultationType, { month, date, excludeAppointmentId: appointment._id });
  return {
    appointment: {
      _id: String(appointment._id),
      consultationType: appointment.consultationType,
      status: appointment.status,
      slotStart: appointment.slotStart,
      slotEnd: appointment.slotEnd,
      missionSchedule: null,
    },
    assignsEarliestSlot: false,
    schedules: [],
    ...options,
  };
};

module.exports = { rescheduleByStaff, staffRescheduleOptions };
