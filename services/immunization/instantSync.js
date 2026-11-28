"use strict";
// Books a baby's next immunization visit within seconds of a change that comes
// without a midwife save: the schedule is verified, a mother's account is linked,
// verified or unlinked, a baby is registered or renamed. It reads committed writes
// from every code path (admin screens, sign-up, the schedule command) through
// change streams, so no 15-minute wait (kape, 2026-11-25). The periodic job stays
// only for reminders and for rebooking visits whose day passed.
const Baby = require("../../models/Baby");
const User = require("../../models/User");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const { startChangeFeed } = require("../../realtime/changeFeed");
const Settings = require("../../models/ImmunizationSettings");
const { runImmunizationAppointmentSync, runAutomaticImmunizationAppointments } = require("./automaticAppointments");
const { loadImmunizationDay } = require("./daySetting");
const { AUTO_SOURCE } = require("./appointmentSync");
const logger = require("../../utils/logger");

// Fields that decide whether an account may hold a baby's visit (see verifiedAccountFilter).
const ACCOUNT_FIELDS = ["masterResidentId", "verificationMethod", "status", "verified", "role"];
// Ages and vaccines too: an admin edit changes the schedule in place for every baby on it (2026-11-28).
const SCHEDULE_FIELDS = ["activationStatus", "effectiveOn", "slots", "vaccines"];
// Never "revision": every sync bumps it, so watching it would sync forever.
const BABY_FIELDS = ["name"];

const touches = (change, fields) =>
  change.action !== "updated" || change.updatedKeys.some((key) => fields.some((field) => key === field || key.startsWith(`${field}.`)));

const syncEach = async (babyIds) => {
  for (const babyId of new Set(babyIds.map(String))) {
    try {
      await runImmunizationAppointmentSync(babyId);
    } catch (error) {
      logger.error("Instant immunization appointment sync failed", { errorName: error?.name });
    }
  }
};

// An account's babies through its current link, plus any baby whose open visit it still holds (an unlink).
const babiesOfAccounts = async (userIds) => {
  const users = await User.find({ _id: { $in: userIds } }).select("masterResidentId").lean();
  const linked = users.map((user) => user.masterResidentId).filter(Boolean);
  const [babies, held] = await Promise.all([
    Baby.find({ motherMasterResidentId: { $in: linked } }).select("_id").lean(),
    Appointment.find({ resident: { $in: userIds }, source: AUTO_SOURCE, status: { $in: ["confirmed", "rescheduled", "processing"] } }).select("immunizationBabyId").lean(),
  ]);
  return [...babies.map((baby) => baby._id), ...held.map((row) => row.immunizationBabyId)];
};

const registrations = [
  {
    name: "immunization:accounts",
    model: User,
    publish: async (changes) => {
      const ids = changes.filter((change) => touches(change, ACCOUNT_FIELDS)).map((change) => change.id);
      if (ids.length) await syncEach(await babiesOfAccounts(ids));
    },
  },
  {
    name: "immunization:babies",
    model: Baby,
    publish: (changes) => syncEach(changes.filter((change) => change.action !== "deleted" && touches(change, BABY_FIELDS)).map((change) => change.id)),
  },
  {
    name: "immunization:schedules",
    model: Schedule,
    publish: async (changes) => {
      const ids = changes.filter((change) => change.action !== "deleted" && touches(change, SCHEDULE_FIELDS)).map((change) => change.id);
      if (!ids.length) return;
      const versions = (await Schedule.find({ _id: { $in: ids } }).select("version").lean()).map((schedule) => schedule.version);
      await syncEach((await Baby.find({ scheduleVersion: { $in: versions } }).select("_id").lean()).map((baby) => baby._id));
    },
  },
  {
    // A new immunization day: every server sharing the database reloads it, then automatic
    // visits move onto it. Visits a mother rescheduled keep their day (appointmentSync).
    name: "immunization:settings",
    model: Settings,
    publish: async (changes) => {
      if (!changes.some((change) => change.action !== "deleted" && touches(change, ["weekday"]))) return;
      await loadImmunizationDay();
      const result = await runAutomaticImmunizationAppointments();
      logger.info("Immunization day changed; automatic visits re-planned", { evaluated: result.evaluated, failed: result.failed });
    },
  },
];

/** Starts the watchers; returns a function that stops them. */
const startImmunizationInstantSync = () => startChangeFeed(registrations);

module.exports = { startImmunizationInstantSync };
