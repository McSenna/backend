"use strict";
// The health center's immunization day, as a Date#getDay() number. Thursday until the
// designated admin picks another day (kape, 2026-11-28). The saved value lives in the
// ImmunizationSettings record; services/immunization/daySetting.js loads it here at
// start-up and after every committed change, from any server sharing the database, so
// every synchronous reader of the category config sees the same day.
const DEFAULT_IMMUNIZATION_WEEKDAY = 4;
// Any day of the week, Sunday included (kape, 2026-11-28). Other services keep their own days.
const ALLOWED_IMMUNIZATION_WEEKDAYS = Object.freeze([0, 1, 2, 3, 4, 5, 6]);
const WEEKDAY_NAMES = Object.freeze(["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]);

let current = DEFAULT_IMMUNIZATION_WEEKDAY;

const isAllowedImmunizationWeekday = (value) => ALLOWED_IMMUNIZATION_WEEKDAYS.includes(value);

const immunizationWeekday = () => current;

const setImmunizationWeekday = (value) => {
  if (!isAllowedImmunizationWeekday(value)) throw new RangeError("The immunization day must be a day of the week, 0 (Sunday) to 6 (Saturday).");
  current = value;
};

module.exports = {
  DEFAULT_IMMUNIZATION_WEEKDAY,
  ALLOWED_IMMUNIZATION_WEEKDAYS,
  WEEKDAY_NAMES,
  isAllowedImmunizationWeekday,
  immunizationWeekday,
  setImmunizationWeekday,
};
