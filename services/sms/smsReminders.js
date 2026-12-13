"use strict";

const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const User = require("../../models/User");
const { BUSINESS_TIME_ZONE, calendarDayIn } = require("../../utils/businessCalendar");
const { queueSmsMessages } = require("./smsQueue");
const { nextDayKey } = require("./smsContent");
const { followUpKey } = require("../followUp/book");
const { IMMUNIZATION } = require("./smsEligibility");
const { immunizationReminders, withoutOptedOut, startOfManilaDay } = require("./smsReminderStages");

const HOUR = 60 * 60 * 1000;
const DAY_BEFORE_LEAD = 24 * HOUR;
const SAME_DAY_LEAD = 3 * HOUR;
// Closer than this to the visit, a reminder no longer helps anyone get there.
const MIN_LEAD = 1 * HOUR;
// Texts go out between 7 AM and 8:59 PM Manila time, never overnight.
const SEND_FROM_HOUR = 7;
const SEND_UNTIL_HOUR = 21;
const FOLLOW_UP_REMINDER_HOUR = 8;
// A follow-up saved within this window gets its "set for you" text; older ones were set before SMS existed.
const FOLLOW_UP_NOTICE_WINDOW = 2 * 24 * HOUR;

const manilaHour = (now) =>
  Number(new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TIME_ZONE, hour: "numeric", hourCycle: "h23" }).format(now));

const appointmentReminders = async (now, { sameDayReminder }) => {
  const windows = [{ stage: "day_before", lead: DAY_BEFORE_LEAD }, ...(sameDayReminder ? [{ stage: "same_day", lead: SAME_DAY_LEAD }] : [])];
  const entries = [];
  for (const { stage, lead } of windows) {
    // Immunization visits follow the schedule's reminder days instead (smsReminderStages).
    const due = await Appointment.find({
      consultationType: { $ne: IMMUNIZATION },
      status: { $in: ["confirmed", "rescheduled"] },
      slotStart: { $gt: new Date(now.getTime() + MIN_LEAD), $lte: new Date(now.getTime() + lead) },
    }).select("resident slotStart assignedAt").lean();
    for (const appointment of due) {
      // Booked inside the reminder window: the confirmation text went out moments ago.
      if (appointment.assignedAt && appointment.slotStart - appointment.assignedAt < lead) continue;
      const slotStart = appointment.slotStart;
      entries.push({
        dedupeKey: `reminder:${stage}:${appointment._id}:${slotStart.getTime()}`,
        type: "appointment_reminder",
        recipient: appointment.resident,
        appointment: appointment._id,
        slotStart,
        values: { slotStart },
        now,
      });
    }
  }
  return entries;
};

const followUpRecipients = async (records) => {
  const masterIds = records.filter((record) => !record.resident && record.masterResidentId).map((record) => record.masterResidentId);
  const linked = masterIds.length
    ? await User.find({ masterResidentId: { $in: masterIds }, role: "resident" }).select("_id masterResidentId").lean()
    : [];
  const byMaster = new Map(linked.map((user) => [user.masterResidentId, user._id]));
  return (record) => record.resident ?? byMaster.get(record.masterResidentId) ?? null;
};

const followUpEntries = async (now) => {
  const today = calendarDayIn(now);
  const tomorrow = nextDayKey(today);
  const records = await MedicalRecord.find({ followUpRequired: true, followUpDate: { $gte: startOfManilaDay(today) } })
    .select("resident masterResidentId followUpDate updatedAt")
    .lean();
  // A follow-up booked as a visit is texted as an appointment, not a second time from the record.
  const booked = await Appointment.find({ automationEventKey: { $in: records.map((record) => followUpKey(record._id)) } })
    .select("sourceEncounter")
    .lean();
  const held = new Set(booked.map((appointment) => String(appointment.sourceEncounter)));
  const recipientOf = await followUpRecipients(records);
  const entries = [];
  for (const record of records.filter((row) => !held.has(String(row._id)))) {
    const recipient = recipientOf(record);
    const followUpDay = calendarDayIn(record.followUpDate);
    if (!recipient || !followUpDay) continue;
    const base = { recipient, medicalRecord: record._id, slotStart: startOfManilaDay(followUpDay), values: { followUpDay }, now };
    const savedRecently = now - new Date(record.updatedAt) < FOLLOW_UP_NOTICE_WINDOW;
    if (savedRecently) entries.push({ ...base, dedupeKey: `follow-up:${record._id}:${followUpDay}`, type: "follow_up_scheduled" });
    // The day before, from 8 AM. A follow-up set today for tomorrow already got its "set for you" text.
    const setToday = calendarDayIn(record.updatedAt) === today;
    if (followUpDay === tomorrow && manilaHour(now) >= FOLLOW_UP_REMINDER_HOUR && !setToday) {
      entries.push({ ...base, dedupeKey: `follow-up-reminder:${record._id}:${followUpDay}`, type: "follow_up_reminder" });
    }
  }
  return entries;
};

/**
 * Queues the reminders that are due now, skipping residents who opted out. Safe to run on
 * every worker pass: dedupe keys make each one once.
 */
const planReminders = async (now = new Date(), { sameDayReminder = false } = {}) => {
  const hour = manilaHour(now);
  if (hour < SEND_FROM_HOUR || hour >= SEND_UNTIL_HOUR) return;
  const entries = [
    ...(await appointmentReminders(now, { sameDayReminder })),
    ...(await immunizationReminders(now)),
    ...(await followUpEntries(now)),
  ];
  await queueSmsMessages(await withoutOptedOut(entries));
};

module.exports = { planReminders, manilaHour };
