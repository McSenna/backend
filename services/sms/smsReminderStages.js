"use strict";

const Appointment = require("../../models/Appointment");
const VaccineSchedule = require("../../models/VaccineSchedule");
const User = require("../../models/User");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { IMMUNIZATION } = require("./smsEligibility");
const { isSmsEnabled } = require("./smsPreference");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// The in-app immunization reminders' default, used when no schedule is active.
const DEFAULT_REMINDER_DAYS = Object.freeze([7, 1, 0]);
// Visits start at 8 AM and texts from 7 AM, so the day-of reminder needs less lead than the 1 hour the others keep.
const SAME_DAY_MIN_LEAD = 30 * 60 * 1000;
// Same rule as the in-app planner: a visit assigned in the last day already got its confirmation text.
const FRESH_ASSIGNMENT = DAY;

/** "YYYY-MM-DD" plus n calendar days. */
const addDays = (dayKey, days) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
};

/** Midnight at the start of a Manila calendar day, as an instant. */
const startOfManilaDay = (dayKey) => new Date(`${dayKey}T00:00:00+08:00`);

/** Day 1 and day 0 share the names of the 24-hour and same-day stages, so a visit never gets both. */
const stageName = (days) => (days === 1 ? "day_before" : days === 0 ? "same_day" : `day_${days}`);

/** The reminder days of the active immunization schedule, the same ones the in-app reminders use. */
const immunizationReminderDays = async () => {
  const schedule = await VaccineSchedule.findOne({ activationStatus: "active" }).sort({ effectiveOn: -1 }).select("reminderDays").lean();
  const days = schedule?.reminderDays?.length ? schedule.reminderDays : DEFAULT_REMINDER_DAYS;
  return [...new Set(days.filter((day) => Number.isInteger(day) && day >= 0))];
};

/**
 * Immunization visits are reminded by Manila calendar day (7, 1 and 0 days before by
 * default), matching the in-app reminders, from the start of the sending window that day.
 */
const immunizationReminders = async (now) => {
  const today = calendarDayIn(now);
  const entries = [];
  for (const days of await immunizationReminderDays()) {
    const day = addDays(today, days);
    const earliest = new Date(now.getTime() + (days === 0 ? SAME_DAY_MIN_LEAD : 0));
    const dayStart = startOfManilaDay(day);
    const due = await Appointment.find({
      consultationType: IMMUNIZATION,
      status: { $in: ["confirmed", "rescheduled"] },
      slotStart: { $gte: dayStart > earliest ? dayStart : earliest, $lt: startOfManilaDay(addDays(day, 1)) },
    }).select("resident slotStart assignedAt").lean();
    for (const appointment of due) {
      if (appointment.assignedAt && now - new Date(appointment.assignedAt) < FRESH_ASSIGNMENT) continue;
      entries.push({
        dedupeKey: `reminder:${stageName(days)}:${appointment._id}:${appointment.slotStart.getTime()}`,
        type: "appointment_reminder",
        recipient: appointment.resident,
        appointment: appointment._id,
        slotStart: appointment.slotStart,
        values: { slotStart: appointment.slotStart },
        immunization: true,
        now,
      });
    }
  }
  return entries;
};

/**
 * Drops reminders for residents who turned texts off, and immunization reminders for those
 * who turned immunization reminders off. Done before queueing so no row is written for
 * them; the send-time check still catches a switch flipped after queueing.
 */
const withoutOptedOut = async (entries) => {
  if (!entries.length) return entries;
  const ids = [...new Set(entries.map((entry) => String(entry.recipient)))];
  const muted = await User.find({
    _id: { $in: ids },
    $or: [{ smsNotificationsEnabled: false }, { immunizationRemindersEnabled: false }],
  })
    .select("smsNotificationsEnabled immunizationRemindersEnabled")
    .lean();
  const byId = new Map(muted.map((user) => [String(user._id), user]));
  return entries.filter((entry) => {
    const user = byId.get(String(entry.recipient));
    if (!user) return true;
    if (!isSmsEnabled(user)) return false;
    return !(entry.immunization && user.immunizationRemindersEnabled === false);
  });
};

module.exports = { immunizationReminders, withoutOptedOut, addDays, startOfManilaDay, stageName, DEFAULT_REMINDER_DAYS };
