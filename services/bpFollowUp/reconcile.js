"use strict";

// Brings one patient's automated BP follow-ups in line with their latest usable reading and
// the saved settings. Everything runs in one transaction under a per-patient lock, so two runs
// for the same patient (a new record and a sweep, or two servers sharing the database) happen
// one after the other and the second finds nothing left to do. Reading, decision, appointment,
// notice, audit entry and state commit together or not at all.
const Appointment = require("../../models/Appointment");
const Settings = require("../../models/BpFollowUpSettings");
const { SETTINGS_ID } = require("../../config/bpFollowUp");
const { withBookingDayLock } = require("../appointment/dayLock");
const { lockAndFindOpenAppointment } = require("../appointment/openAppointment");
const { todayManila } = require("../immunization/calendar");
const { decideFollowUp, followUpKey, periodFor } = require("./followUpPlan");
const { loadAccount, latestReading, upcomingVisits } = require("./patientReadings");
const { findFollowUpSlot, createFollowUp, cancelFollowUp } = require("./placement");
const { logFollowUpBooked, logFollowUpCancelled } = require("./audit");
const { saveState, removeState } = require("./stateStore");

const CANCEL_REASON = "A newer reading is in the normal range, so this follow-up is no longer needed";

const loadSettings = (session) => Settings.findById(SETTINGS_ID).session(session).lean();

const keyedAppointment = (account, latest, today, session) => {
  if (!account || !latest) return null;
  const { period } = periodFor(latest.readingOn, today);
  return Appointment.findOne({ "bpFollowUp.key": followUpKey(account._id, latest.recordId, period) })
    .select("_id status")
    .session(session)
    .lean();
};

const carryOut = async ({ decision, account, now, session }) => {
  if (decision.cancel?.length) {
    for (const appointmentId of decision.cancel) {
      const row = await cancelFollowUp({ appointmentId, reason: CANCEL_REASON, session });
      if (row) await logFollowUpCancelled({ appointment: row, configRevision: decision.configRevision, session });
    }
    return decision;
  }
  if (!decision.book) return decision;
  // One open appointment per patient, any service: a later run books once it is closed.
  if (await lockAndFindOpenAppointment(account._id, session)) {
    return { ...decision, state: "has_open_appointment", followUpOn: decision.book.targetOn };
  }
  const start = await findFollowUpSlot({ fromOn: decision.book.targetOn, lastOn: decision.book.lastOn, now, session });
  if (!start) return { ...decision, state: "no_open_slot", followUpOn: decision.book.targetOn };
  const row = await createFollowUp({ account, start, book: decision.book, decision, now, session });
  await logFollowUpBooked({ appointment: row, configRevision: decision.configRevision, session });
  return { ...decision, appointmentId: row._id, followUpOn: todayManila(row.slotStart) };
};

/** One account. Returns the recorded state, e.g. { state: "scheduled", appointmentId }. */
const reconcileAccount = async (residentId, { now = new Date() } = {}) =>
  withBookingDayLock(`bp-follow-up:${residentId}`, async (session) => {
    const today = todayManila(now);
    const settings = await loadSettings(session);
    const account = await loadAccount(residentId, session);
    if (!account) return { state: "no_account" };
    const identity = { residentId: account._id, masterResidentId: account.masterResidentId || null };
    const { latest, skippedNewer } = await latestReading(identity, session);
    const upcoming = await upcomingVisits(account._id, today, session);
    const keyed = await keyedAppointment(account, latest, today, session);
    const decision = decideFollowUp({ settings, hasAccount: account.usable, latest, today, upcoming, keyed, residentId: account._id });
    const done = await carryOut({ decision, account, now, session });
    const result = { ...done, skippedNewer };
    await saveState({ subject: { resident: account._id, masterResidentId: identity.masterResidentId }, result, now, session });
    // The identity now has an account, so the "no account" entry it may have had is over.
    if (identity.masterResidentId) await removeState(`master:${identity.masterResidentId}`, session);
    return result;
  });

/** A master list resident with records but no account: nothing can be booked, but the panel should know. */
const reconcileUnlinked = async (masterResidentId, { now = new Date() } = {}) =>
  withBookingDayLock(`bp-follow-up:master:${masterResidentId}`, async (session) => {
    const settings = await loadSettings(session);
    const { latest, skippedNewer } = await latestReading({ masterResidentId }, session);
    const decision = decideFollowUp({ settings, hasAccount: false, latest, today: todayManila(now) });
    const result = { ...decision, skippedNewer };
    await saveState({ subject: { resident: null, masterResidentId }, result, now, session });
    return result;
  });

module.exports = { reconcileAccount, reconcileUnlinked, CANCEL_REASON };
