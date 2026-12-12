"use strict";

const Appointment = require("../../models/Appointment");
const { getCategoryKeysForRole, getQueueRole } = require("../../config/consultationCategories");
const { conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { todayBounds, dayKey } = require("../../utils/dateWindow");
const { withBookingDayLock } = require("../appointment/dayLock");
const { WAITING_STATUSES, byCallOrder, isCallable } = require("./callOrder");
const { recordCallNotice } = require("./callNotice");

/**
 * A line is one clinical role's services on one day (the doctor's checkups and
 * consultations, the midwife's, the BHW's), with one patient in the room at a time,
 * as the staff queue already shows it. Every call on a line runs under the line's
 * lock, so two calls (a doctor's tap and an automatic call, or two servers) are
 * serialized and the second sees what the first committed.
 */
const lineKeyOf = (role, bounds) => `queue-line:${role}:${dayKey(bounds.start)}`;

const lineFilter = (role, bounds) => ({
  consultationType: { $in: getCategoryKeysForRole(role) },
  slotStart: { $gte: bounds.start, $lt: bounds.end },
});

const roomBusy = (role, bounds, session) =>
  Appointment.exists({ ...lineFilter(role, bounds), status: "processing" }).session(session);

/** The line has been opened today: a visit on it was completed. Before that the staff call the first patient. */
const lineStarted = (role, bounds, session) =>
  Appointment.exists({
    consultationType: { $in: getCategoryKeysForRole(role) },
    status: "completed",
    completedAt: { $gte: bounds.start, $lt: bounds.end },
  }).session(session);

/** Waiting and checked in today becomes processing, with its notice, or nothing changes. */
const markCalled = async (id, { bounds, now, actorId, note, session }) => {
  const called = await Appointment.findOneAndUpdate(
    { _id: id, status: { $in: WAITING_STATUSES }, checkedInAt: { $gte: bounds.start, $lt: bounds.end } },
    {
      $set: { status: "processing", processingAt: now },
      $push: { statusHistory: { status: "processing", timestamp: now, changedBy: actorId ?? null, note } },
    },
    { returnDocument: "after", session }
  );
  if (called) await recordCallNotice({ appointment: called, session });
  return called;
};

/**
 * Calls the next checked-in patient when the room is free. Anyone not checked in
 * is passed over, not removed: once they check in they are ranked with the rest.
 * `requireStarted` keeps a check-in before the first visit of the day from opening the line.
 */
const callNextInLine = ({ role, now = new Date(), requireStarted = false }) => {
  const bounds = todayBounds(now);
  return withBookingDayLock(lineKeyOf(role, bounds), async (session) => {
    if (await roomBusy(role, bounds, session)) return { called: null, reason: "room_busy" };
    if (requireStarted && !(await lineStarted(role, bounds, session))) return { called: null, reason: "not_started" };

    const waiting = await Appointment.find({ ...lineFilter(role, bounds), status: { $in: WAITING_STATUSES } })
      .populate("resident", "dateOfBirth")
      .session(session)
      .lean();
    const [next] = waiting.filter((row) => isCallable(row, bounds)).sort(byCallOrder(now));
    if (!next) return { called: null, reason: "nobody_checked_in" };

    const called = await markCalled(next._id, { bounds, now, session, note: "Called in automatically" });
    return { called, reason: "called" };
  });
};

/** A staff member calls one patient. Only a checked-in patient may be called, and only into a free room. */
const callVisit = async ({ appointmentId, actorId, now = new Date() }) => {
  const found = await Appointment.findById(appointmentId).select("consultationType").lean();
  if (!found) throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  const role = getQueueRole(found.consultationType);
  const bounds = todayBounds(now);

  return withBookingDayLock(lineKeyOf(role, bounds), async (session) => {
    const row = await Appointment.findById(appointmentId).session(session).lean();
    if (!row) throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
    if (row.status === "processing") return { appointment: row, alreadyCalled: true };
    if (!WAITING_STATUSES.includes(row.status)) {
      throw conflict(`An appointment that is ${row.status} cannot be started.`, ERROR_CODES.INVALID_STATUS_TRANSITION);
    }
    if (!isCallable(row, bounds)) {
      throw conflict("This patient has not checked in yet. Only patients who have checked in can be called in.", ERROR_CODES.NOT_CHECKED_IN);
    }
    if (await roomBusy(role, bounds, session)) {
      throw conflict("Another patient is being seen. Complete that visit before calling the next patient.", ERROR_CODES.QUEUE_ROOM_BUSY);
    }
    const appointment = await markCalled(row._id, { bounds, now, actorId, session, note: "" });
    return { appointment, alreadyCalled: false };
  });
};

module.exports = { lineKeyOf, callNextInLine, callVisit };
