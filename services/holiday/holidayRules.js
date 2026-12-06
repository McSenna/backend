"use strict";

const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { dayKeyOf, dayStartOf } = require("../immunization/weeklyCalendar");

// Pure holiday rules, with no database access, so unit tests can pin the clock.
// Every date is an Asia/Manila calendar day ("YYYY-MM-DD"); the server clock is
// pinned to that zone (server.js), so dayKeyOf(slotStart) is the barangay's day.

const NAME_MAX = 80;
// Long enough for a Christmas break; longer is almost always a mistyped year.
const MAX_RANGE_DAYS = 31;
const DAY_MS = 24 * 60 * 60 * 1000;

const SHORT_DAY = { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" };

/** "Thu, Dec 25, 2026" for a day key, independent of the server clock. */
const formatDayKey = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", SHORT_DAY);

/** "Thu, Dec 25, 2026" or "Thu, Dec 24, 2026 to Fri, Dec 25, 2026". */
const formatRange = ({ startDate, endDate }) =>
  startDate === endDate ? formatDayKey(startDate) : `${formatDayKey(startDate)} to ${formatDayKey(endDate)}`;

const daysInRange = (startDate, endDate) =>
  Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS) + 1;

/** The day key of a stored date (a mission date, a slot start), in the app timezone. */
const dayKeyOfDate = (value) => dayKeyOf(new Date(value));

/** Inclusive at both ends: a holiday ending Dec 25 still covers 23:59 that night. */
const covers = (holiday, dayKey) => holiday.startDate <= dayKey && dayKey <= holiday.endDate;

const holidayCovering = (holidays, dayKey) => holidays.find((holiday) => covers(holiday, dayKey)) ?? null;

const rangesOverlap = (a, b) => a.startDate <= b.endDate && b.startDate <= a.endDate;

/** What a resident or staff member reads when a booking lands on a holiday. */
const holidayClosedMessage = (holiday, dayKey) =>
  `The health center is closed on ${formatDayKey(dayKey)} for ${holiday.name}. Appointments can't be booked on holidays. Please choose another date.`;

const readDay = (raw, label) => {
  if (raw == null || raw === "") throw badRequest(`Please choose the ${label}.`, ERROR_CODES.MISSING_FIELDS);
  const dayStart = dayStartOf(raw);
  if (!dayStart) throw badRequest(`The ${label} must be a real date, like 2026-12-25.`, ERROR_CODES.VALIDATION_ERROR);
  return dayKeyOf(dayStart);
};

/**
 * A holiday from staff input. One date when no end date is sent. The end may
 * not be before the start, the range may not run past MAX_RANGE_DAYS, and it
 * may not end before today: a holiday that is over can no longer block anything.
 */
const parseHolidayInput = (payload = {}, now = new Date()) => {
  const name = typeof payload.name === "string" ? payload.name.trim().replace(/\s+/g, " ") : "";
  if (!name) throw badRequest("Please enter the holiday name, like Christmas Day.", ERROR_CODES.MISSING_FIELDS);
  if (name.length > NAME_MAX) {
    throw badRequest(`The holiday name can be up to ${NAME_MAX} characters.`, ERROR_CODES.VALIDATION_ERROR);
  }

  const startDate = readDay(payload.startDate, "start date");
  const endDate = payload.endDate == null || payload.endDate === "" ? startDate : readDay(payload.endDate, "end date");
  if (endDate < startDate) {
    throw badRequest("The end date can't be before the start date.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (daysInRange(startDate, endDate) > MAX_RANGE_DAYS) {
    throw badRequest(`A holiday can cover up to ${MAX_RANGE_DAYS} days. Add a second holiday for a longer closure.`, ERROR_CODES.VALIDATION_ERROR);
  }
  if (endDate < dayKeyOf(now)) {
    throw badRequest("That holiday has already passed. Choose today or a later date.", ERROR_CODES.VALIDATION_ERROR);
  }
  return { name, startDate, endDate };
};

module.exports = {
  NAME_MAX,
  MAX_RANGE_DAYS,
  covers,
  dayKeyOfDate,
  formatDayKey,
  formatRange,
  holidayClosedMessage,
  holidayCovering,
  parseHolidayInput,
  rangesOverlap,
};
