"use strict";

const Holiday = require("../../models/Holiday");
const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { dayKeyOfDate, holidayClosedMessage } = require("./holidayRules");

const PUBLIC_FIELDS = "_id name startDate endDate source";
// A national holiday staff hid as wrong never closes a day.
const IN_FORCE = { hidden: { $ne: true } };

/** The holiday covering one day, or null. Pass the booking's session so the read joins its transaction. */
const findHolidayOn = (dayKey, session = null) =>
  Holiday.findOne({ ...IN_FORCE, startDate: { $lte: dayKey }, endDate: { $gte: dayKey } })
    .select(PUBLIC_FIELDS)
    .session(session)
    .lean();

/** Every holiday touching [fromKey, toKey], earliest first. */
const listHolidaysBetween = (fromKey, toKey, session = null) =>
  Holiday.find({ ...IN_FORCE, startDate: { $lte: toKey }, endDate: { $gte: fromKey } })
    .select(PUBLIC_FIELDS)
    .sort({ startDate: 1 })
    .session(session)
    .lean();

/**
 * The server-side guard every booking path runs inside its lock, so no client
 * can place a visit on a holiday. `date` is a day start, slot start or mission
 * date; its day is read in the app timezone.
 */
const assertNotHoliday = async (date, session = null) => {
  const dayKey = dayKeyOfDate(date);
  const holiday = await findHolidayOn(dayKey, session);
  if (holiday) throw conflict(holidayClosedMessage(holiday, dayKey), ERROR_CODES.HOLIDAY_CLOSED);
};

module.exports = { IN_FORCE, findHolidayOn, listHolidaysBetween, assertNotHoliday };
