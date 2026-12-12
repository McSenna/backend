"use strict";

const ProviderAbsence = require("../../models/ProviderAbsence");
const { getCategory } = require("../../config/consultationCategories");
const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { findHolidayOn } = require("../holiday/holidayStore");
const { addDays, dayKeyOf, dayStartOf } = require("../immunization/weeklyCalendar");
const { findFollowUpSlot } = require("./slot");

const LOOK_AHEAD_DAYS = 56;

/** Why nobody can be seen on that day, or null when the health center is open to this doctor. */
const closedReason = async ({ dayKey, categoryKey, doctorId, session }) => {
  if (!getCategory(categoryKey).serviceWeekdays.includes(dayStartOf(dayKey).getDay())) {
    return "The health center does not see patients on that day. Choose another date.";
  }
  if (await findHolidayOn(dayKey, session)) return "That date is a holiday. Choose another date.";
  const away = await ProviderAbsence.exists({ provider: doctorId, startDate: { $lte: dayKey }, endDate: { $gte: dayKey } }).session(session);
  return away ? "You are recorded as away on that date. Choose another date." : null;
};

/** The next day after `fromDayKey` with room, or null when none is found in eight weeks. */
const nextOpenFollowUpDay = async ({ fromDayKey, categoryKey, doctorId, session, excludeId, now }) => {
  for (let offset = 1; offset <= LOOK_AHEAD_DAYS; offset += 1) {
    const dayKey = dayKeyOf(addDays(dayStartOf(fromDayKey), offset));
    if (await closedReason({ dayKey, categoryKey, doctorId, session })) continue;
    if (await findFollowUpSlot({ categoryKey, dayKey, doctorId, session, excludeId, now, lock: false })) return dayKey;
  }
  return null;
};

const monthDay = (dayKey) =>
  new Date(`${dayKey}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

const refuse = (message) => conflict(message, ERROR_CODES.FOLLOW_UP_DATE_UNAVAILABLE);

/** The time the follow-up takes on the doctor's date, or a refusal saying what to do instead. */
const assertFollowUpDate = async ({ dayKey, categoryKey, doctorId, session, excludeId, now }) => {
  const reason = await closedReason({ dayKey, categoryKey, doctorId, session });
  if (reason) throw refuse(reason);
  const slot = await findFollowUpSlot({ categoryKey, dayKey, doctorId, session, excludeId, now });
  if (slot) return slot;
  const next = await nextOpenFollowUpDay({ fromDayKey: dayKey, categoryKey, doctorId, session, excludeId, now });
  throw refuse(next ? `That date is full. The next open date is ${monthDay(next)}.` : "That date is full. Choose another date.");
};

module.exports = { assertFollowUpDate, nextOpenFollowUpDay, closedReason };
