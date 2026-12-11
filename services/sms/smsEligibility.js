"use strict";

const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { isSmsEnabled } = require("./smsPreference");

const ACTIVE = new Set(["confirmed", "rescheduled"]);
const CLOSED = new Set(["cancelled", "declined"]);

const sameInstant = (left, right) =>
  Boolean(left && right) && new Date(left).getTime() === new Date(right).getTime();

/**
 * Whether a text still tells the truth when it is about to go out (or be retried).
 * A visit moved or closed since the text was written gets its own newer text, so the
 * old one is held back rather than sent with a stale schedule.
 */
const isStillCurrent = async (sms) => {
  if (sms.type === "follow_up_scheduled" || sms.type === "follow_up_reminder") {
    const record = await MedicalRecord.findById(sms.medicalRecord).select("followUpRequired followUpDate").lean();
    return Boolean(record?.followUpRequired) && calendarDayIn(record.followUpDate) === calendarDayIn(sms.slotStart);
  }
  const appointment = await Appointment.findById(sms.appointment).select("status slotStart").lean();
  if (!appointment) return false;
  if (sms.type === "appointment_cancelled") return CLOSED.has(appointment.status);
  return ACTIVE.has(appointment.status) && sameInstant(appointment.slotStart, sms.slotStart);
};

const IMMUNIZATION = "immunization";

/**
 * Why the resident does not want this text, or null when they do. Checked right before
 * every send, so turning texts off also stops ones already queued. Turning immunization
 * reminders off silences the reminder texts for immunization visits too; confirm, move and
 * cancel texts follow the main switch only.
 */
const optOutReason = async (sms, user) => {
  if (!isSmsEnabled(user)) return "sms_opted_out";
  if (sms.type !== "appointment_reminder" || user.immunizationRemindersEnabled !== false) return null;
  const immunization = await Appointment.exists({ _id: sms.appointment, consultationType: IMMUNIZATION });
  return immunization ? "reminders_off" : null;
};

module.exports = { isStillCurrent, optOutReason, IMMUNIZATION };
