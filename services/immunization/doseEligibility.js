"use strict";
// A dose is entered or changed only once the baby is old enough for it (kape, 2026-11-26).
// The age is the dose's schedule slot (birth, 6/10/14 weeks, 9/12 months), the same date the
// checklist shows as its routine target. Minimum intervals between doses are not part of it.
const AppError = require("../../utils/AppError");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const { targetDate, todayManila } = require("./calendar");

const dayLabel = (day) =>
  new Date(`${day}T12:00:00.000Z`).toLocaleDateString("en-PH", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });

const ageLabel = (slot) => (slot.days === 0 ? "birth" : `${slot.label} of age`);

/** The first day the baby is old enough for the dose. */
const eligibleFrom = (baby, slot) => targetDate(baby.dateOfBirth, slot);

const ageError = (message, from) => new AppError(message, HTTP_STATUS.CONFLICT, ERROR_CODES.DOSE_AGE_NOT_REACHED, { eligibleFrom: from });

/** Every write to a dose (record, correct, void, draft, follow-up) stops here while the baby is too young. */
const assertDoseAgeReached = (baby, slot, today = todayManila()) => {
  const from = eligibleFrom(baby, slot);
  if (from <= today) return;
  throw ageError(`This dose is given from ${ageLabel(slot)}. The baby reaches that age on ${dayLabel(from)}, and the dose can be recorded or planned from that day.`, from);
};

/** A dose cannot be dated before the baby was old enough for it. */
const assertGivenAtAge = (baby, slot, administeredOn) => {
  const from = eligibleFrom(baby, slot);
  if (!administeredOn || administeredOn >= from) return;
  throw ageError(`The administration date is before the baby reached ${ageLabel(slot)} on ${dayLabel(from)}. Check the date.`, from);
};

module.exports = { eligibleFrom, assertDoseAgeReached, assertGivenAtAge };
