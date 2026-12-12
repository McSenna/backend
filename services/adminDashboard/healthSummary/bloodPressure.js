"use strict";

// Blood pressure checks, and how many people's latest reading is in the high range. "High" is
// only ever the designated administrator's saved range (BP follow-up settings): no threshold is
// written here. Range results are a classification of patients' readings, so, like the BP
// follow-up panel, only the designated administrator receives them; other admins get the
// reading counts and a reason.
const MedicalRecord = require("../../../models/MedicalRecord");
const Settings = require("../../../models/BpFollowUpSettings");
const { SERVICE, SETTINGS_ID } = require("../../../config/bpFollowUp");
const { classifyReading, readingOf } = require("../../bpFollowUp/classify");
const { addDays, todayManila } = require("../../immunization/calendar");
const { countPeople, personKeyer } = require("./people");

const RECORD_FIELDS = "resident masterResidentId source serviceDetails completedAt";
const HIGH = new Set(["high", "low_and_high"]);

/** Newest first by date of care, ties to the record saved later, as patientReadings.js orders them. */
const newestFirst = (filter) =>
  MedicalRecord.find(filter).sort({ completedAt: -1, createdAt: -1, _id: -1 }).select(RECORD_FIELDS).lean();

/** Each person's newest usable reading inside the lookback window, classified with the saved ranges. */
const classifyLatest = async (settings, now) => {
  const since = new Date(`${addDays(todayManila(now), -settings.lookbackDays)}T00:00:00+08:00`);
  const records = await newestFirst({ serviceType: SERVICE, completedAt: { $gte: since } });
  const keyOf = await personKeyer(records);
  const latest = new Map();
  for (const record of records) {
    const key = keyOf(record);
    if (!key || latest.has(key)) continue;
    const reading = readingOf(record);
    if (reading.ok) latest.set(key, classifyReading(reading, settings.thresholds).result);
  }
  const results = [...latest.values()];
  return {
    status: "ready",
    lookbackDays: settings.lookbackDays,
    patientsWithReading: results.length,
    high: results.filter((result) => HIGH.has(result)).length,
  };
};

const rangeSummary = async ({ canSeeRanges, now }) => {
  if (!canSeeRanges) return { status: "restricted" };
  const settings = await Settings.findById(SETTINGS_ID).select("thresholds lookbackDays").lean();
  if (!settings) return { status: "not_set" };
  return classifyLatest(settings, now);
};

const loadBloodPressureSummary = async ({ since, now, canSeeRanges }) => {
  const [records, highRange] = await Promise.all([
    MedicalRecord.find({ serviceType: SERVICE, completedAt: { $gte: since } }).select("resident masterResidentId source").lean(),
    rangeSummary({ canSeeRanges, now }),
  ]);
  return { readings: records.length, patients: await countPeople(records), highRange };
};

module.exports = { loadBloodPressureSummary };
