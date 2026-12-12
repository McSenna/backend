"use strict";

// The day of the month (Manila calendar) on which next month's doctor visits open
// to resident requests. The health center's policy, not a clinical rule.
const OPENING_DAY = 13;

// A follow-up set before that day has a medical mission takes a time from these
// hours, and moves into the mission if the mission runs at other times.
const FOLLOW_UP_HOURS = Object.freeze({
  morningStart: "08:00",
  morningEnd: "12:00",
  afternoonStart: "13:00",
  afternoonEnd: "17:00",
});

module.exports = { OPENING_DAY, FOLLOW_UP_HOURS };
