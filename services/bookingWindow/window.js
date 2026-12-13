"use strict";

const { OPENING_DAY } = require("../../config/bookingWindow");
const { calendarDayIn } = require("../../utils/businessCalendar");

// Visits set by staff or the system keep their date whatever is open.
const EXEMPT_SOURCES = new Set(["doctor_follow_up", "auto_referral", "staff_booked"]);

// Test seam: the window depends on the date, and tests must not.
const clock = { now: () => new Date() };

const utcDay = (year, monthIndex, day) => new Date(Date.UTC(year, monthIndex, day)).toISOString().slice(0, 10);

/**
 * The open window as calendar days. Worked out from the date alone, so a server
 * that was off on the opening day is right the moment it starts again.
 */
const bookingWindowOf = (now = clock.now()) => {
  const [year, month, day] = calendarDayIn(now).split("-").map(Number);
  const nextMonthOpen = day >= OPENING_DAY;
  const openMonth = month - 1 + (nextMonthOpen ? 1 : 0);
  return {
    openThrough: utcDay(year, openMonth + 1, 0),
    nextMonthOpen,
    opensOn: utcDay(year, openMonth, OPENING_DAY),
    monthKey: utcDay(year, openMonth, 1).slice(0, 7),
  };
};

const isWindowExempt = (appointment) => EXEMPT_SOURCES.has(appointment?.source);

module.exports = { bookingWindowOf, isWindowExempt, clock };
