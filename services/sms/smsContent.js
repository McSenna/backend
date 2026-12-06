"use strict";

const { HEALTH_CENTER_NAME } = require("../../config/healthCenter");
const { BUSINESS_TIME_ZONE, calendarDayIn } = require("../../utils/businessCalendar");

// Texts land on lock screens and shared family phones, so they carry only the
// schedule and the place: no name, no service, no reason, no clinical detail.
const PLACE = HEALTH_CENTER_NAME;
const LOCALE = "en-PH";

// Plain ASCII keeps a text in the 160-character GSM alphabet. One non-GSM character
// (ICU puts a narrow no-break space before "AM") would cut each part to 70 characters.
const toGsmSafe = (text) =>
  String(text)
    .replace(/[\u00a0\u2000-\u200b\u202f\u205f\u3000]/g, " ")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[^\x20-\x7e\n]/g, "")
    .replace(/ {2,}/g, " ")
    .trim();

const longDate = (instant) =>
  instant.toLocaleDateString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, weekday: "short", month: "short", day: "numeric", year: "numeric" });
const shortDate = (instant) => instant.toLocaleDateString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, month: "short", day: "numeric" });
const clock = (instant) => instant.toLocaleTimeString(LOCALE, { timeZone: BUSINESS_TIME_ZONE, hour: "numeric", minute: "2-digit" });

/** A "YYYY-MM-DD" calendar day as "Thu, Dec 17, 2026", with no time zone shift. */
const longDay = (dayKey) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString(LOCALE, {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
  });
};

const nextDayKey = (dayKey) => {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
};

/** "today" or "tomorrow" in Manila terms, or null when the day is further out. */
const relativeDay = (dayKey, now) => {
  const today = calendarDayIn(now);
  if (dayKey === today) return "today";
  if (dayKey === nextDayKey(today)) return "tomorrow";
  return null;
};

const at = (instant) => `${longDate(instant)} at ${clock(instant)}`;

const TEMPLATES = Object.freeze({
  appointment_approved: ({ slotStart }) =>
    `MaslogCare: Your appointment is confirmed for ${at(slotStart)} at ${PLACE}. Please arrive 10 minutes early.`,

  appointment_rescheduled: ({ slotStart, previousSlotStart }) =>
    previousSlotStart
      ? `MaslogCare: Your appointment was moved from ${shortDate(previousSlotStart)}, ${clock(previousSlotStart)} to ${at(slotStart)} at ${PLACE}. Please note the new schedule.`
      : `MaslogCare: Your appointment was moved to ${at(slotStart)} at ${PLACE}. Please note the new schedule.`,

  appointment_cancelled: ({ slotStart }) =>
    slotStart
      ? `MaslogCare: Your appointment on ${at(slotStart)} has been cancelled. To book again, open the MaslogCare app or contact ${PLACE}.`
      : `MaslogCare: Your appointment request was not approved. Open the MaslogCare app for details or contact ${PLACE}.`,

  appointment_reminder: ({ slotStart, now }) => {
    const when = relativeDay(calendarDayIn(slotStart), now);
    return `MaslogCare reminder: You have an appointment ${when ? `${when}, ` : "on "}${at(slotStart)} at ${PLACE}.`;
  },

  follow_up_scheduled: ({ followUpDay }) =>
    `MaslogCare: A follow-up visit has been set for you on ${longDay(followUpDay)} at ${PLACE}. We will text you a reminder the day before.`,

  follow_up_reminder: ({ followUpDay, now }) => {
    const when = relativeDay(followUpDay, now);
    return `MaslogCare reminder: Your follow-up visit is ${when ? `${when}, ` : "on "}${longDay(followUpDay)} at ${PLACE}.`;
  },
});

/** The text for one SMS type. Throws on an unknown type so a typo never sends an empty text. */
const buildSmsText = (type, values) => {
  const template = TEMPLATES[type];
  if (!template) throw new Error(`Unknown SMS type: ${type}`);
  return toGsmSafe(template({ now: new Date(), ...values }));
};

module.exports = { buildSmsText, toGsmSafe, nextDayKey };
