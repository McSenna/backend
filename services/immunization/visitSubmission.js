"use strict";
// Reads and checks what the immunization visit screen sends. The screen already shows only
// eligible doses, but the server decides again on save: another midwife may have recorded a dose,
// or the day may have changed while the screen stayed open (kape, 2026-11-26).
const AppError = require("../../utils/AppError");
const { badRequest, conflict } = require("../../utils/AppError");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { NOTES_MAX_LENGTH, OUT_OF_STOCK_REASON, SITES, SKIP_REASONS, VITALS } = require("../../config/immunizationVisit");
const { addDays } = require("./calendar");
const { assertDoseAgeReached } = require("./doseEligibility");
const { text } = require("./validation");

const MAX_DOSES = 20;

const list = (value, label) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_DOSES) throw badRequest(`${label} must be a list of at most ${MAX_DOSES}.`);
  return value;
};

const vital = (value, range, label) => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < range.min || value > range.max)
    throw badRequest(`${label} must be a number from ${range.min} to ${range.max}.`);
  return value;
};

/** The request body, shape-checked. Clinical checks need the baby's records: see `planDoseWrites`. */
const readSubmission = (body) => {
  const doses = list(body.doses, "Doses").map((dose) => ({
    doseKey: text(dose?.doseKey, "Vaccine dose", 80, true),
    batchId: String(assertValidObjectId(dose?.batchId, "batch")),
    site: text(dose?.site, "Site", 120, true),
  }));
  const skipped = list(body.skipped, "Skipped doses").map((entry) => {
    const reason = text(entry?.reason, "Reason", 40);
    if (reason && !SKIP_REASONS.includes(reason) && reason !== OUT_OF_STOCK_REASON) throw badRequest("Choose a listed reason.");
    return { doseKey: text(entry?.doseKey, "Vaccine dose", 80, true), reason };
  });
  const keys = [...doses, ...skipped].map((entry) => entry.doseKey);
  if (new Set(keys).size !== keys.length) throw badRequest("Each dose can be listed only once.");
  return {
    doses,
    skipped,
    weightKg: vital(body.weightKg, VITALS.weightKg, "Weight"),
    temperatureC: vital(body.temperatureC, VITALS.temperatureC, "Temperature"),
    notes: text(body.notes, "Notes", NOTES_MAX_LENGTH),
  };
};

const findDose = (schedule, doseKey) => {
  for (const vaccine of schedule.vaccines) {
    const index = vaccine.doses.findIndex((dose) => dose.key === doseKey);
    if (index !== -1) return { vaccine, index, dose: vaccine.doses[index], slot: schedule.slots.find((slot) => slot.key === vaccine.doses[index].slot) };
  }
  throw badRequest("Choose a dose from the baby's schedule.");
};

const isGiven = (record) => record?.state === "administered" && Boolean(record.administeredOn);

const doseName = ({ vaccine, index }) => `${vaccine.shortName || vaccine.name}${vaccine.doses.length > 1 ? ` ${index + 1}` : ""}`;

/** A dose may be given today only after the previous dose of its vaccine, and at least the interval after it. */
const assertGivableToday = (baby, found, records, today) => {
  const name = doseName(found);
  if (isGiven(records.get(found.dose.key))) throw conflict(`${name} is already recorded. Reload the visit.`, ERROR_CODES.CONFLICT);
  assertDoseAgeReached(baby, found.slot, today);
  if (found.index === 0) return;
  const previous = records.get(found.vaccine.doses[found.index - 1].key);
  if (!isGiven(previous)) throw conflict(`${name} is given after the previous dose of ${found.vaccine.shortName || found.vaccine.name}. Reload the visit.`, ERROR_CODES.DOSE_ORDER_NOT_REACHED);
  const from = addDays(previous.administeredOn, found.vaccine.minIntervalDays ?? 0);
  if (from > today)
    throw new AppError(`${name} can be given from ${from}, ${found.vaccine.minIntervalDays} days after the previous dose. Reload the visit.`, HTTP_STATUS.CONFLICT, ERROR_CODES.DOSE_INTERVAL_NOT_REACHED, { eligibleFrom: from });
};

/**
 * Every dose to record today, with its vaccine and the site checked against the vaccine's options,
 * and the skipped doses limited to ones not already given. `records` maps dose key to stored row.
 */
const planDoseWrites = ({ baby, schedule, records, submission, today }) => {
  const writes = submission.doses.map((entry) => {
    const found = findDose(schedule, entry.doseKey);
    assertGivableToday(baby, found, records, today);
    if (!(SITES[found.vaccine.key] ?? []).includes(entry.site)) throw badRequest(`Choose a listed site for ${doseName(found)}.`);
    return { ...entry, ...found, name: doseName(found), current: records.get(entry.doseKey) ?? null };
  });
  const skipped = submission.skipped.filter((entry) => {
    findDose(schedule, entry.doseKey);
    return !isGiven(records.get(entry.doseKey));
  });
  return { writes, skipped };
};

module.exports = { readSubmission, planDoseWrites };
