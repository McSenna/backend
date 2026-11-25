"use strict";
// The periodic pass of the same sync every clinical save runs: it picks up what
// changes without a save (a verified account link, schedule activation, a due
// date passing without a visit). Running it again changes nothing.
const mongoose = require("mongoose");
const Baby = require("../../models/Baby");
const { syncImmunizationAppointment } = require("./appointmentSync");
const { recordBookingFailure } = require("./bookingOutcome");
const logger = require("../../utils/logger");

/**
 * One baby's sync in its own transaction, fenced on the baby like every clinical write.
 * A run that throws rolls back whole (no visit without its notice), is recorded on the
 * baby as failed, and is tried again by the next pass.
 */
const runImmunizationAppointmentSync = async (babyId, options = {}) => {
  const now = options.now ?? new Date();
  const session = await mongoose.startSession();
  let outcome = null;
  try {
    await session.withTransaction(async () => {
      await Baby.updateOne({ _id: babyId }, { $inc: { revision: 1 } }, { session });
      outcome = await syncImmunizationAppointment(babyId, { ...options, now, session });
    });
  } catch (error) {
    await recordBookingFailure(babyId, error, now).catch(() => {});
    throw error;
  } finally {
    await session.endSession();
  }
  return outcome;
};

/** Every baby, every pass, so a run missed during downtime or a failed one is caught up. Counts each outcome. */
const runAutomaticImmunizationAppointments = async ({ now = new Date(), immunizationDays } = {}) => {
  const result = { evaluated: 0, failed: 0, outcomes: {} };
  for await (const baby of Baby.find({}).select("_id").lean().cursor()) {
    result.evaluated++;
    try {
      const { state } = await runImmunizationAppointmentSync(baby._id, { now, immunizationDays });
      result.outcomes[state] = (result.outcomes[state] ?? 0) + 1;
    } catch (error) {
      result.failed++;
      logger.error("Automatic immunization appointment sync failed", { errorName: error?.name, errorCode: error?.code });
    }
  }
  return result;
};

module.exports = { runAutomaticImmunizationAppointments, runImmunizationAppointmentSync };
