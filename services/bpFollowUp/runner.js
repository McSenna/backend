"use strict";

// Entry points that run reconcile.js for one patient or for everyone. A failed run rolls back
// whole, is marked on the patient's entry and in System Logs, and is tried again by the next
// sweep; it never stops the others.
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const Settings = require("../../models/BpFollowUpSettings");
const State = require("../../models/BpFollowUpState");
const User = require("../../models/User");
const { ENCODABLE_SOURCES } = require("../../config/medicalRecordSources");
const { SERVICE, SETTINGS_ID, SOURCE } = require("../../config/bpFollowUp");
const { addDays, todayManila } = require("../immunization/calendar");
const logger = require("../../utils/logger");
const { reconcileAccount, reconcileUnlinked } = require("./reconcile");
const { saveFailure, subjectKeyOf } = require("./stateStore");
const { logFollowUpFailed } = require("./audit");

const isEnabled = async () => Boolean((await Settings.findById(SETTINGS_ID).select("enabled").lean())?.enabled);

const guarded = async (subject, work) => {
  try {
    return await work();
  } catch (error) {
    const now = new Date();
    await saveFailure({ subject, now }).catch(() => {});
    await logFollowUpFailed({ subjectKey: subjectKeyOf(subject), error });
    logger.error("BP follow-up check failed", { errorName: error?.name, errorCode: error?.code });
    return { state: "failed" };
  }
};

const runForAccount = (residentId, options) => guarded({ resident: residentId }, () => reconcileAccount(residentId, options));
const runForUnlinked = (masterResidentId, options) => guarded({ resident: null, masterResidentId }, () => reconcileUnlinked(masterResidentId, options));

/** Accounts and unlinked master list residents a sweep must look at, from the records and the open follow-ups. */
const sweepCandidates = async ({ lookbackDays, now }) => {
  const since = new Date(`${addDays(todayManila(now), -lookbackDays)}T00:00:00+08:00`);
  const recent = { serviceType: SERVICE, deletedAt: null, completedAt: { $gte: since } };
  const [direct, encoded, held, tracked] = await Promise.all([
    MedicalRecord.distinct("resident", { ...recent, resident: { $type: "objectId" } }),
    MedicalRecord.distinct("masterResidentId", { ...recent, source: { $in: ENCODABLE_SOURCES }, masterResidentId: { $type: "string" } }),
    Appointment.distinct("resident", { source: SOURCE, status: { $in: ["confirmed", "rescheduled"] } }),
    State.find({}).select("resident masterResidentId").lean(),
  ]);
  const masterIds = [...new Set([...encoded, ...tracked.filter((row) => !row.resident && row.masterResidentId).map((row) => row.masterResidentId)])];
  const holders = await User.find({ masterResidentId: { $in: masterIds }, role: "resident" }).select("_id masterResidentId").lean();
  const linked = new Set(holders.map((user) => user.masterResidentId));
  const accounts = new Set([...direct, ...held, ...holders.map((user) => user._id), ...tracked.filter((row) => row.resident).map((row) => row.resident)].map(String));
  return { accounts: [...accounts], unlinked: masterIds.filter((id) => !linked.has(id)) };
};

/** Every patient automation may concern. Off means nothing is checked and nothing is booked. */
const runBpFollowUpSweep = async ({ now = new Date() } = {}) => {
  const settings = await Settings.findById(SETTINGS_ID).lean();
  if (!settings?.enabled) return { skipped: true, evaluated: 0, failed: 0, states: {} };
  const { accounts, unlinked } = await sweepCandidates({ lookbackDays: settings.lookbackDays, now });
  const summary = { skipped: false, evaluated: 0, failed: 0, states: {} };
  const count = ({ state }) => {
    summary.evaluated += 1;
    if (state === "failed") summary.failed += 1;
    summary.states[state] = (summary.states[state] ?? 0) + 1;
  };
  for (const id of accounts) count(await runForAccount(id, { now }));
  for (const id of unlinked) count(await runForUnlinked(id, { now }));
  return summary;
};

/** The accounts (and unlinked identities) whose BP records these are, deleted ones included. */
const subjectsOfRecords = async (recordIds) => {
  const records = await MedicalRecord.find({ _id: { $in: recordIds }, serviceType: SERVICE }).withDeleted().select("resident masterResidentId source").lean();
  const masterIds = [...new Set(records.filter((row) => ENCODABLE_SOURCES.includes(row.source) && row.masterResidentId).map((row) => row.masterResidentId))];
  const holders = await User.find({ masterResidentId: { $in: masterIds }, role: "resident" }).select("_id masterResidentId").lean();
  const linked = new Set(holders.map((user) => user.masterResidentId));
  const accounts = new Set([...records.filter((row) => row.resident).map((row) => String(row.resident)), ...holders.map((user) => String(user._id))]);
  return { accounts: [...accounts], unlinked: masterIds.filter((id) => !linked.has(id)) };
};

const runForRecords = async (recordIds, options = {}) => {
  if (!(await isEnabled())) return;
  const { accounts, unlinked } = await subjectsOfRecords(recordIds);
  for (const id of accounts) await runForAccount(id, options);
  for (const id of unlinked) await runForUnlinked(id, options);
};

const runForAccounts = async (accountIds, options = {}) => {
  if (!(await isEnabled())) return;
  for (const id of new Set(accountIds.map(String))) await runForAccount(id, options);
};

module.exports = { runBpFollowUpSweep, runForAccount, runForRecords, runForAccounts, sweepCandidates };
