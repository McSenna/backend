"use strict";
// An immunization visit is completed only during the session (kape, 2026-11-26: Thursday from
// 8:00 AM to 12:00 noon). The day and hours are the immunization category's, read in the
// barangay's time zone, so moving the session moves this rule with it.
const AppError = require("../../utils/AppError");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const { getCategory } = require("../../config/consultationCategories");
const { BUSINESS_TIME_ZONE } = require("../../utils/businessCalendar");
const { serviceDaysPhrase } = require("../appointment/serviceDayRules");

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const minutesOf = (clock) => {
  const [hours, minutes] = clock.split(":").map(Number);
  return hours * 60 + minutes;
};

const clockLabel = (clock) => {
  const minutes = minutesOf(clock);
  const hours = Math.floor(minutes / 60);
  return `${((hours + 11) % 12) + 1}:${String(minutes % 60).padStart(2, "0")} ${hours >= 12 ? "PM" : "AM"}`;
};

const localTime = (now, timeZone) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return { weekday: WEEKDAYS.indexOf(parts.weekday), minutes: Number(parts.hour) * 60 + Number(parts.minute) };
};

/** The time the midwife's completion is checked against. Tests pin it; nothing else changes it. */
const clock = { now: () => new Date() };

/** `weekdays` defaults to the configured immunization days; the sync passes the days it schedules on. */
const isVisitCompletionOpen = (now = clock.now(), { weekdays, timeZone = BUSINESS_TIME_ZONE } = {}) => {
  const { serviceWeekdays, serviceCompletionWindows, serviceWindows } = getCategory("immunization");
  const { weekday, minutes } = localTime(now, timeZone);
  return (weekdays ?? serviceWeekdays).includes(weekday) && (serviceCompletionWindows ?? serviceWindows).some(({ start, end }) => minutes >= minutesOf(start) && minutes < minutesOf(end));
};

const windowText = () =>
  (getCategory("immunization").serviceCompletionWindows ?? getCategory("immunization").serviceWindows).map(({ start, end }) => `from ${clockLabel(start)} to ${clockLabel(end)}`).join(" or ");

/** Refuses outside the session. The server's clock decides, never the device's. */
const assertVisitCompletionOpen = (now = clock.now(), timeZone = BUSINESS_TIME_ZONE) => {
  if (isVisitCompletionOpen(now, { timeZone })) return;
  throw new AppError(
    `Immunization visits can be completed only during the session: ${serviceDaysPhrase("immunization")} ${windowText()}, ${timeZone} time.`,
    HTTP_STATUS.CONFLICT,
    ERROR_CODES.VISIT_COMPLETION_WINDOW_CLOSED,
    { timeZone },
  );
};

module.exports = { clock, isVisitCompletionOpen, assertVisitCompletionOpen };
