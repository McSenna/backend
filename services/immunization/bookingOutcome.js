"use strict";
// What the automatic booking decided for each baby, kept on the baby so staff can see why a
// visit is missing and a later look can tell whether the job ran (2026-11-25: a baby due
// since Nov 11 had no visit because the schedule was unverified, and nothing said so).
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const { planNextVisit } = require("./nextVisitPlan");

/** Outcomes that leave a baby with vaccines due and no visit booked. */
const NOT_BOOKED = ["unverified", "no_account", "parent_cancelled", "full", "failed"];

/**
 * Nothing is booked from an unverified schedule. The day it would book is still worked out
 * from that schedule, for staff only; a record the planner cannot read leaves it unknown
 * rather than failing the save that asked.
 */
const unverifiedOutcome = async ({ baby, today, immunizationDays, session }) => {
  const pending = await Schedule.findOne({ version: baby.scheduleVersion }).session(session).lean();
  if (!pending) return { state: "unverified", date: null };
  const records = await Dose.find({ babyId: baby._id }).session(session).lean();
  try {
    return { state: "unverified", date: planNextVisit({ dateOfBirth: baby.dateOfBirth, schedule: pending, records, today, immunizationDays })?.date ?? null };
  } catch (error) {
    if (error instanceof RangeError) return { state: "unverified", date: null };
    throw error;
  }
};

/** Inside the run's transaction, so the outcome commits with the booking it describes. */
const recordBookingOutcome = (babyId, outcome, now, session) =>
  Baby.updateOne(
    { _id: babyId },
    { $set: { autoBooking: { state: outcome.state, visitOn: outcome.date ?? outcome.appointment?.date ?? null, checkedAt: now, errorName: null } } },
    { session },
  );

/** After a run rolled back. The error's name only: messages can carry record values. */
const recordBookingFailure = (babyId, error, now) =>
  Baby.updateOne({ _id: babyId }, { $set: { autoBooking: { state: "failed", visitOn: null, checkedAt: now, errorName: error?.name ?? "Error" } } });

/**
 * Babies whose doses are due with no visit booked, by reason, for staff who handle
 * immunization. Counts only. Null for a scope without immunization.
 */
const loadImmunizationBookingSummary = async (visibleKeys) => {
  if (visibleKeys !== null && !visibleKeys.includes("immunization")) return null;
  const [rows, verified] = await Promise.all([
    Baby.aggregate([
      // A failed run has no day; any other reason without one means no dose is due.
      { $match: { $or: [{ "autoBooking.state": "failed" }, { "autoBooking.state": { $in: NOT_BOOKED }, "autoBooking.visitOn": { $type: "string" } }] } },
      { $group: { _id: "$autoBooking.state", count: { $sum: 1 } } },
    ]),
    Schedule.exists({ activationStatus: "active" }),
  ]);
  return { scheduleVerified: Boolean(verified), notBooked: Object.fromEntries(rows.map((row) => [row._id, row.count])) };
};

module.exports = { NOT_BOOKED, unverifiedOutcome, recordBookingOutcome, recordBookingFailure, loadImmunizationBookingSummary };
