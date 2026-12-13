"use strict";
const { addDays, todayManila } = require("./calendar");
const { getCategory } = require("../../config/consultationCategories");
const { parseHHMM } = require("../../utils/slotAvailability");

const BOOKED = ["confirmed", "rescheduled", "processing", "completed"];
const OPEN = ["confirmed", "rescheduled", "processing"];

// The appointment holding a dose: its soonest open visit from today on, else the latest one.
const visitHolding = (dose, appointments, today) => {
  const holding = appointments
    .filter((row) => row.slotStart && BOOKED.includes(row.status) && row.immunizationDoseKeys?.includes(dose.key))
    .sort((a, b) => new Date(a.slotStart) - new Date(b.slotStart));
  return holding.find((row) => OPEN.includes(row.status) && todayManila(new Date(row.slotStart)) >= today) ?? holding.at(-1);
};

/**
 * Dose views with the appointment that holds each dose. A dose with no visit gets
 * its planned visit day from `proposed` (dose key to day) as a not-reserved date.
 */
const withAssignedVisits = (doses, appointments, today, dueWindowDays, proposed = new Map()) =>
  doses.map((dose) => {
    if (dose.status === "Administered") return dose;
    const eligible = dose.record?.state !== "void" || Boolean(dose.record.followUpOn);
    const visit = eligible ? visitHolding(dose, appointments, today) : null;
    if (!visit) return { ...dose, proposedThursday: eligible ? proposed.get(dose.key) ?? null : null };
    const scheduledOn = todayManila(new Date(visit.slotStart));
    let status = scheduledOn > today ? "Upcoming" : today > addDays(scheduledOn, dueWindowDays) ? "Overdue" : "Due";
    if (dose.record?.state === "deferred") status = "Deferred";
    if (dose.status === "Requires review") status = "Requires review";
    return { ...dose, scheduledOn, status, appointmentId: String(visit._id), appointmentAt: visit.slotStart, proposedThursday: scheduledOn };
  });

/** The 10-minute positions of one immunization day, in Manila time. */
const positionsOn = (day) => {
  const category = getCategory("immunization");
  return category.serviceWindows.flatMap((window) => {
    const starts = [];
    for (let minute = parseHHMM(window.start); minute + category.durationMinutes <= parseHHMM(window.end); minute += category.durationMinutes)
      starts.push(new Date(require("./weeklyCalendar").dayStartOf(day).getTime() + minute * 60000));
    return starts;
  });
};

module.exports = { withAssignedVisits, positionsOn };
