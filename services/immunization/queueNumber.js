"use strict";

const { positionsOn } = require("./appointmentPlan");
const { todayManila } = require("./calendar");

// Visits that still hold their place in the Thursday line.
const HOLDS_PLACE = new Set(["confirmed", "rescheduled", "processing"]);

/**
 * The visit's place in the Thursday line: positions are handed out first come,
 * first served in 10-minute steps, so the Nth start of the day is number N.
 */
const queueNumberOf = (slotStart) => {
  if (!slotStart) return null;
  const start = new Date(slotStart);
  if (Number.isNaN(start.getTime())) return null;
  const index = positionsOn(todayManila(start)).findIndex((position) => position.getTime() === start.getTime());
  return index === -1 ? null : index + 1;
};

/** The number a resident sees on a booked immunization visit; null for anything else. */
const residentQueueNumber = (appointment) =>
  appointment?.consultationType === "immunization" && HOLDS_PLACE.has(appointment.status)
    ? queueNumberOf(appointment.slotStart)
    : null;

module.exports = { queueNumberOf, residentQueueNumber };
