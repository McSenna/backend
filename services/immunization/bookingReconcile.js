"use strict";
// Checks or catches up the automatic immunization booking for babies already in the
// registry (2026-11-25). The dry run is the real sync inside a transaction that is always
// rolled back, so what it reports is what applying would do, and nothing is written:
// no visit, notice, baby or schedule change. The one exception is the empty day-lock
// document a first booking of a day creates outside any transaction (no patient data).
const mongoose = require("mongoose");
const Baby = require("../../models/Baby");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const { syncImmunizationAppointment, AUTO_SOURCE } = require("./appointmentSync");
const { runImmunizationAppointmentSync } = require("./automaticAppointments");
const { todayManila } = require("./calendar");

const OPEN = ["confirmed", "rescheduled", "processing"];

class RolledBack extends Error {}

const upcomingVisit = async (babyId, now) => {
  const row = await Appointment.findOne({ immunizationBabyId: babyId, source: AUTO_SOURCE, status: { $in: OPEN }, slotStart: { $gte: new Date(`${todayManila(now)}T00:00:00+08:00`) } }).sort({ slotStart: 1 }).lean();
  return row ? { _id: String(row._id), date: todayManila(row.slotStart) } : null;
};

const preview = async (baby, { assumeVerified, now, immunizationDays }) => {
  const session = await mongoose.startSession();
  let outcome = null;
  try {
    await session.withTransaction(async () => {
      if (assumeVerified) await Schedule.updateOne({ version: baby.scheduleVersion }, { $set: { activationStatus: "active" } }, { session });
      await Baby.updateOne({ _id: baby._id }, { $inc: { revision: 1 } }, { session });
      outcome = await syncImmunizationAppointment(baby._id, { session, now, immunizationDays });
      throw new RolledBack();
    });
  } catch (error) {
    if (!(error instanceof RolledBack)) throw error;
  } finally {
    await session.endSession();
  }
  return outcome;
};

/** What a run does to the baby's upcoming automatic visit. An unverified schedule leaves it alone. */
const changeOf = (before, outcome) => {
  const booked = ["scheduled", "awaiting_completion"].includes(outcome.state) ? outcome.appointment : null;
  if (!before) return booked ? "book" : "none";
  if (!booked) return outcome.state === "unverified" ? "none" : "withdraw";
  if (String(booked._id) !== before._id) return "replace";
  return booked.date === before.date ? "none" : "move";
};

/** Babies holding more than one upcoming automatic visit. Always zero unless something is wrong. */
const countDuplicates = async (now) => {
  const rows = await Appointment.aggregate([
    { $match: { source: AUTO_SOURCE, status: { $in: OPEN }, slotStart: { $gte: new Date(`${todayManila(now)}T00:00:00+08:00`) } } },
    { $group: { _id: "$immunizationBabyId", visits: { $sum: 1 } } },
    { $match: { visits: { $gt: 1 } } },
  ]);
  return rows.length;
};

const tally = (counts, key) => {
  counts[key] = (counts[key] ?? 0) + 1;
};

/**
 * Every baby, or only `babyIds`. Dry run unless `apply`. `assumeVerified` previews what
 * verifying the schedule would book; it never applies.
 */
const reconcileImmunizationBookings = async ({ apply = false, assumeVerified = false, babyIds = null, now = new Date(), immunizationDays } = {}) => {
  if (apply && assumeVerified) throw new Error("--assume-verified only previews. Verify the schedule, then apply.");
  const report = { mode: apply ? "apply" : "dry-run", assumeVerified, evaluated: 0, outcomes: {}, changes: {}, failed: 0, duplicates: 0, babies: [] };
  const filter = babyIds ? { _id: { $in: babyIds.map((id) => new mongoose.Types.ObjectId(String(id))) } } : {};
  for await (const baby of Baby.find(filter).select("_id scheduleVersion").sort({ _id: 1 }).lean().cursor()) {
    report.evaluated++;
    const before = await upcomingVisit(baby._id, now);
    try {
      const outcome = apply
        ? await runImmunizationAppointmentSync(baby._id, { now, immunizationDays })
        : await preview(baby, { assumeVerified, now, immunizationDays });
      const change = changeOf(before, outcome);
      tally(report.outcomes, outcome.state);
      if (change !== "none") tally(report.changes, change);
      report.babies.push({ babyId: String(baby._id), state: outcome.state, visitOn: outcome.date ?? outcome.appointment?.date ?? null, change });
    } catch (error) {
      report.failed++;
      report.babies.push({ babyId: String(baby._id), state: "failed", errorName: error?.name ?? "Error", change: "none" });
    }
  }
  report.duplicates = await countDuplicates(now);
  return report;
};

module.exports = { reconcileImmunizationBookings };
