"use strict";

// Re-checks BP follow-ups within seconds of a committed change, from any code path or server:
// a BP record saved, edited or deleted (completion, encoding, correction), the settings saved
// (thresholds, the window, on or off), or an account linked, unlinked or blocked. The periodic
// sweep (scheduler.js) catches whatever a missed event or a restart left behind.
const MedicalRecord = require("../../models/MedicalRecord");
const Settings = require("../../models/BpFollowUpSettings");
const User = require("../../models/User");
const { startChangeFeed } = require("../../realtime/changeFeed");
const logger = require("../../utils/logger");
const { runBpFollowUpSweep, runForAccounts, runForRecords } = require("./runner");

// What decides a reading: its numbers, its date, its owner and whether it was deleted.
const RECORD_FIELDS = ["serviceDetails", "completedAt", "deletedAt", "resident", "masterResidentId", "serviceType"];
const SETTINGS_FIELDS = ["enabled", "thresholds", "lookbackDays"];
const ACCOUNT_FIELDS = ["masterResidentId", "status", "verified", "role"];

const touches = (change, fields) =>
  change.action === "created" || change.updatedKeys.some((key) => fields.some((field) => key === field || key.startsWith(`${field}.`)));

const live = (changes, fields) => changes.filter((change) => change.action !== "deleted" && touches(change, fields)).map((change) => change.id);

const report = (label) => (error) => logger.error(label, { errorName: error?.name, errorCode: error?.code });

const registrations = [
  {
    name: "bpFollowUp:records",
    model: MedicalRecord,
    publish: async (changes) => {
      const ids = live(changes, RECORD_FIELDS);
      if (ids.length) await runForRecords(ids).catch(report("BP follow-up record sync failed"));
    },
  },
  {
    name: "bpFollowUp:settings",
    model: Settings,
    publish: async (changes) => {
      if (!live(changes, SETTINGS_FIELDS).length) return;
      const summary = await runBpFollowUpSweep().catch(report("BP follow-up sweep after a settings change failed"));
      if (summary) logger.info("BP follow-up settings changed; patients re-checked", { evaluated: summary.evaluated, failed: summary.failed });
    },
  },
  {
    name: "bpFollowUp:accounts",
    model: User,
    publish: async (changes) => {
      const ids = live(changes, ACCOUNT_FIELDS);
      if (ids.length) await runForAccounts(ids).catch(report("BP follow-up account sync failed"));
    },
  },
];

/** Starts the watchers; returns a function that stops them. */
const startBpFollowUpInstantSync = () => startChangeFeed(registrations);

module.exports = { startBpFollowUpInstantSync, registrations };
