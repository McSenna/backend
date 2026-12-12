"use strict";

const { getQueueRole } = require("../../config/consultationCategories");
const { todayBounds } = require("../../utils/dateWindow");
const logger = require("../../utils/logger");
const { callNextInLine } = require("./lineCall");

// Every clinical line calls the next patient by itself (kape, 2026-12-12).
const AUTO_CALL_ROLES = Object.freeze(["doctor", "midwife", "bhw"]);

const isToday = (value, now) => {
  const { start, end } = todayBounds(now);
  const time = value ? new Date(value).getTime() : NaN;
  return time >= start.getTime() && time < end.getTime();
};

/**
 * Runs after the change that may free the room or add someone to call has
 * committed: a completed visit, a check-in, or a dose save that may have closed an
 * immunization visit. It never undoes that change, so a failure is logged (no
 * names or ids of people) and the staff can still call in by hand. Only a
 * completion may call the first patient of the day; the staff call that one.
 */
const autoCallAfter = async ({ visit, trigger, now = new Date() }) => {
  const role = getQueueRole(visit?.consultationType);
  if (!AUTO_CALL_ROLES.includes(role)) return null;
  // Closing an older visit late does not call anyone into today's room.
  if (!isToday(visit.slotStart, now)) return null;
  try {
    const { called } = await callNextInLine({ role, now, requireStarted: trigger !== "completion" });
    return called;
  } catch (error) {
    logger.warn("Automatic call-in failed", { route: `queue-call:${trigger}`, errorName: error?.name, errorMessage: error?.message });
    return null;
  }
};

module.exports = { AUTO_CALL_ROLES, autoCallAfter };
