"use strict";

// Slot writes for automated BP follow-ups, inside the caller's transaction. A follow-up takes
// a slot exactly as a resident's BP booking does: the same day lock, the same holiday check,
// the same open-slot rule and the same namespaced slot key (regularSchedule/booking.js).
const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const { pushStatusHistory } = require("../../models/Appointment");
const { SERVICE, SOURCE } = require("../../config/bpFollowUp");
const { computeAgeYears, ageToTier } = require("../../utils/priorityQueue");
const { lockBookingDay } = require("../appointment/dayLock");
const { findHolidayOn } = require("../holiday/holidayStore");
const { addDays } = require("../immunization/calendar");
const { dayLockKey } = require("../immunization/weeklyBooking");
const { dayStartOf } = require("../immunization/weeklyCalendar");
const { loadBookedOnDay } = require("../regularSchedule/availability");
const { dayClosure, openStartsOn } = require("../regularSchedule/calendar");
const { slotFields } = require("../regularSchedule/booking");
const { recordBookedNotice, recordCancelledNotice } = require("./notices");

const BOOKED_NOTE = "Booked automatically as a weekly BP follow-up";

/**
 * The earliest open BP slot from `fromOn` through `lastOn` (day keys). A closed weekday, a
 * holiday, a day whose times have passed or a full day moves on to the next day of the week.
 * Each day is read under its lock, so a resident booking the same slot waits for this one.
 */
const findFollowUpSlot = async ({ fromOn, lastOn, now, session }) => {
  for (let day = fromOn; day <= lastOn; day = addDays(day, 1)) {
    const dayStart = dayStartOf(day);
    if (dayClosure(SERVICE, dayStart, now)) continue;
    if (await findHolidayOn(day, session)) continue;
    await lockBookingDay(dayLockKey(SERVICE, dayStart), session);
    const booked = await loadBookedOnDay(SERVICE, dayStart, session);
    const [start] = openStartsOn({ categoryKey: SERVICE, dayStart, booked, now });
    if (start) return start;
  }
  return null;
};

/** A confirmed BP checking visit for the account, with its booking notice in the same transaction. */
const createFollowUp = async ({ account, start, book, decision, now, session }) => {
  const ageYears = computeAgeYears(account.dateOfBirth);
  const ageTier = ageToTier(ageYears);
  const [row] = await Appointment.create(
    [
      {
        _id: new mongoose.Types.ObjectId(),
        resident: account._id,
        consultationType: SERVICE,
        description: "Weekly follow-up visit",
        status: "confirmed",
        ageTier,
        prioritySortKey: ageTier,
        ageAtSubmission: ageYears,
        ...slotFields(SERVICE, start),
        assignedBy: null,
        assignedAt: now,
        approvedAt: now,
        source: SOURCE,
        bpFollowUp: { key: book.key, record: decision.recordId, period: book.period, configRevision: decision.configRevision },
        statusHistory: [{ status: "confirmed", timestamp: now, changedBy: null, note: BOOKED_NOTE }],
      },
    ],
    { session }
  );
  await recordBookedNotice({ appointment: row, session });
  return row;
};

/**
 * A system cancellation keeps the appointment and its history and frees its slot, as a
 * resident's cancellation does. Clearing the key lets the same week be booked again if a
 * later change asks for it; a resident's own cancellation keeps the key and is respected.
 */
const cancelFollowUp = async ({ appointmentId, reason, session }) => {
  const row = await Appointment.findOne({ _id: appointmentId, source: SOURCE, status: { $in: ["confirmed", "rescheduled"] } }).session(session);
  if (!row) return null;
  const previousSlotStart = row.slotStart;
  row.set({ status: "cancelled", cancelReason: reason, slotStart: null, slotEnd: null, immunizationSlotKey: null, assignedCategoryKey: null, assignedDurationMinutes: null });
  if (row.bpFollowUp) row.bpFollowUp.key = null;
  pushStatusHistory(row, "cancelled", null, reason);
  await row.save({ session });
  await recordCancelledNotice({ appointment: row, previousSlotStart, session });
  return row;
};

module.exports = { findFollowUpSlot, createFollowUp, cancelFollowUp };
