"use strict";

const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const STALE_MESSAGE = "This appointment has already been updated. Please refresh and try again.";

const instantOf = (value) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? null : time;
};

/**
 * Refuses a staff change made from an out-of-date screen. `expected` is the
 * status and start the screen showed; older apps send none, and are let through.
 * Call it on a copy read inside the change's lock or transaction.
 */
const assertUnchanged = (appointment, expected) => {
  if (!expected || typeof expected !== "object") return;
  const sameStatus = expected.status === appointment.status;
  const sameStart = instantOf(expected.slotStart) === instantOf(appointment.slotStart);
  if (!sameStatus || !sameStart) throw conflict(STALE_MESSAGE, ERROR_CODES.INVALID_STATUS_TRANSITION);
};

module.exports = { assertUnchanged, STALE_MESSAGE };
