"use strict";

const { getCategory, isQueuedService, resolveDurationMinutes } = require("../../config/consultationCategories");
const { FOLLOW_UP_HOURS } = require("../../config/bookingWindow");
const { dayKeyOf, startOfDay } = require("../immunization/weeklyCalendar");
const { parseDateParam, parseMonthParam } = require("../regularSchedule/availability");
const { daysOfMonth, monthKeyOf, scheduleSummary } = require("../regularSchedule/calendar");
const { describeDays } = require("./openDays");

const MINUTE_MS = 60 * 1000;

/** The same fields a weekly service reports, for a doctor service that has none of its own. */
const queuedSummary = (categoryKey, now) => ({
  timeZone: process.env.TZ || "Asia/Manila",
  intervalMinutes: resolveDurationMinutes(categoryKey),
  today: dayKeyOf(startOfDay(now)),
  weekdays: getCategory(categoryKey).serviceWeekdays.map((weekday) => ({
    weekday,
    windows: [
      { start: FOLLOW_UP_HOURS.morningStart, end: FOLLOW_UP_HOURS.morningEnd },
      { start: FOLLOW_UP_HOURS.afternoonStart, end: FOLLOW_UP_HOURS.afternoonEnd },
    ],
  })),
  closedDays: [],
  bookingHorizonWeeks: null,
  lastBookableDate: null,
});

const publicDay = ({ open, listed, ...day }) => day;

const pad = (n) => String(n).padStart(2, "0");

/** As the weekly calendar's slot, but with the length this visit takes. `time` is the Manila wall clock. */
const toSlot = ({ start, durationMinutes }) => ({
  start: start.toISOString(),
  end: new Date(start.getTime() + durationMinutes * MINUTE_MS).toISOString(),
  time: `${pad(start.getHours())}:${pad(start.getMinutes())}`,
  period: start.getHours() < 12 ? "morning" : "afternoon",
});

const withSlots = (day) => ({ ...publicDay(day), slots: day.listed.map(toSlot) });

/** The month and the chosen day's open times, in the shape the app's calendar already reads. */
const listUpcomingOptions = async ({ user, categoryKey, month = null, date = null, now = new Date() }) => {
  const chosenDay = date ? parseDateParam(date) : null;
  const base = chosenDay ?? now;
  const monthStart = month ? parseMonthParam(month) : new Date(base.getFullYear(), base.getMonth(), 1);
  const describe = (days) => describeDays({ categoryKey, staffId: user.userId, days, now });

  const { days, holidays } = await describe(daysOfMonth(monthStart));
  const inMonth = chosenDay && days.find((day) => day.dateKey === dayKeyOf(chosenDay));
  const firstOpen = !month && !date ? days.find((day) => day.status === "open") : null;
  const shown = inMonth ?? firstOpen ?? (chosenDay ? (await describe([chosenDay])).days[0] : null);

  return {
    consultationType: categoryKey,
    scheduling: "regular",
    schedule: isQueuedService(categoryKey) ? queuedSummary(categoryKey, now) : scheduleSummary(categoryKey, now),
    month: { monthKey: monthKeyOf(monthStart), days: days.map(publicDay) },
    day: shown ? withSlots(shown) : null,
    holidays: holidays.map(({ name, startDate, endDate }) => ({ name, startDate, endDate })),
  };
};

module.exports = { listUpcomingOptions };
