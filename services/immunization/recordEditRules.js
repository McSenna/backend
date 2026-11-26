"use strict";
// Reads and checks one save of the midwife's immunization record editor. The app checks the same
// rules first (features/immunization/record/edit/editRules.ts); these decide (kape, 2026-11-26).
// Every rule is listed for sign-off in maslogcare-immunization-record/CLINICAL_RULES.md.
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { SITES } = require("../../config/immunizationVisit");
const config = require("../../config/immunizationRecordEdit");
const { requireDate, targetDate } = require("./calendar");
const { longDay } = require("./recordEditState");
const { text } = require("./validation");

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const isDay = (value) => {
  try { requireDate(value); return true; } catch { return false; }
};

const invalid = (message, field) => badRequest(message, ERROR_CODES.RECORD_EDIT_INVALID, { field });

const readBaby = (body) => {
  const baby = body && typeof body === "object" ? body : {};
  const values = {};
  if (baby.name !== undefined) values.name = text(baby.name, "Baby name", config.NAME_MAX_LENGTH);
  if (baby.sex !== undefined) {
    if (!["female", "male"].includes(baby.sex)) throw invalid("Choose Girl or Boy.", "sex");
    values.sex = baby.sex;
  }
  if (baby.dateOfBirth !== undefined) {
    if (!isDay(baby.dateOfBirth)) throw invalid("Enter the date of birth.", "dateOfBirth");
    values.dateOfBirth = baby.dateOfBirth;
  }
  return values;
};

const readDose = (entry) => {
  const doseKey = text(entry?.doseKey, "Vaccine dose", 80, true);
  if (entry.remove === true) return { doseKey, remove: true };
  const where = entry.where === "elsewhere" ? "elsewhere" : entry.where === "here" ? "here" : null;
  if (!where) throw invalid("Choose where the dose was given.", `${doseKey}.where`);
  return {
    doseKey,
    remove: false,
    state: {
      date: text(entry.date, "Date given", 10),
      time: text(entry.time, "Time", 5),
      where,
      facility: where === "elsewhere" ? text(entry.facility, "Facility", config.FACILITY_MAX_LENGTH) : "",
      proof: where === "elsewhere" ? text(entry.proof, "Proof", 40) : "",
      lot: text(entry.lot, "Batch", config.LOT_MAX_LENGTH),
      site: text(entry.site, "Site", 120),
      reaction: text(entry.reaction, "Reaction", config.REACTION_MAX_LENGTH),
    },
  };
};

/** The request, shape-checked. Clinical checks need the stored record: see `checkEdit`. */
const readEdit = (body) => {
  if (!config.EDIT_REASONS.includes(body.reason)) throw invalid("Choose why you are changing this record.", "reason");
  const doses = body.doses === undefined ? [] : body.doses;
  if (!Array.isArray(doses) || doses.length > 15) throw badRequest("Doses must be a list of at most 15.");
  const read = doses.map(readDose);
  if (new Set(read.map((dose) => dose.doseKey)).size !== read.length) throw badRequest("Each dose can be listed only once.");
  return {
    version: text(body.version, "Record version", 64, true),
    reason: body.reason,
    note: text(body.note, "Note", config.NOTE_MAX_LENGTH),
    baby: readBaby(body.baby),
    doses: read,
  };
};

const sitesFor = (vaccineKey) => SITES[vaccineKey] ?? [];

/** The record after this edit: the stored given doses with the request's additions, changes and removals. */
const applyEdit = ({ schedule, before, edit }) => {
  const doses = { ...before.doses };
  for (const entry of edit.doses) {
    const vaccine = schedule.vaccines.find((item) => item.doses.some((dose) => dose.key === entry.doseKey));
    if (!vaccine) throw badRequest("Choose a dose from the baby's schedule.");
    if (entry.remove) {
      delete doses[entry.doseKey];
      continue;
    }
    const sites = sitesFor(vaccine.key);
    const state = { ...entry.state };
    // A vaccine with one site has nothing to choose; the stored value says where it went.
    if (sites.length === 1 && state.where === "here") state.site = sites[0];
    // A dose given here keeps the facility it was saved with; the server sets it for a new one.
    if (state.where === "here") state.facility = before.doses[entry.doseKey]?.where === "here" ? before.doses[entry.doseKey].facility : "";
    doses[entry.doseKey] = state;
  }
  return { baby: { ...before.baby, ...edit.baby }, doses };
};

const checkDose = ({ key, state, saved, vaccine, slot, baby, today, batchNumbers }) => {
  const field = (name) => `${key}.${name}`;
  if (!state.date) throw invalid("Enter the date it was given.", field("date"));
  if (!isDay(state.date)) throw invalid("Enter a real date.", field("date"));
  if (state.date < baby.dateOfBirth) throw invalid("This is before the baby was born.", field("date"));
  if (state.date > today) throw invalid("This date is in the future.", field("date"));
  const from = targetDate(baby.dateOfBirth, slot);
  // Kape's rule (2026-11-26): no dose dated before the baby reached the dose's age.
  if (state.date < from) throw invalid(`This is before the baby reached ${slot.label} (${longDay(from)}).`, field("date"));
  if (state.time && !TIME.test(state.time)) throw invalid("Enter the time like 09:30.", field("time"));
  const sites = sitesFor(vaccine.key);
  if (state.site && sites.length && !sites.includes(state.site)) throw invalid("Choose a listed site.", field("site"));
  if (state.where === "here") {
    // A dose saved here before batches and sites were recorded has none on file; a correction must not invent one.
    const lotOptional = saved?.where === "here" && !saved.lot;
    if (!state.lot && !lotOptional) throw invalid("Choose the batch.", field("lot"));
    if (state.lot && state.lot !== saved?.lot && !(batchNumbers[vaccine.key] ?? []).includes(state.lot)) throw invalid("Choose a listed batch.", field("lot"));
    if (sites.length > 1 && !state.site && !(saved?.where === "here" && !saved.site)) throw invalid("Choose the site.", field("site"));
    return;
  }
  if (!state.facility) throw invalid("Enter where it was given.", field("facility"));
  if (!config.PROOFS.includes(state.proof)) throw invalid("Choose what you checked.", field("proof"));
};

const shortOf = (vaccine) => vaccine.shortName || vaccine.name;

/** Doses of one vaccine are recorded in order: no dose without the one before it. */
const checkOrder = ({ vaccine, before, after, touched }) => {
  vaccine.doses.forEach((dose, index) => {
    const previous = index > 0 ? vaccine.doses[index - 1].key : null;
    if (!previous || !after[dose.key] || after[previous]) return;
    const short = shortOf(vaccine);
    if (before[previous] && touched.has(previous)) throw invalid(`Remove ${short} ${index + 1} first. Later doses depend on this one.`, `${previous}.remove`);
    throw invalid(`Add ${short} ${index} first. Doses of the same vaccine are recorded in order.`, `${dose.key}.order`);
  });
};

/** Each dose of a vaccine is dated after the one before it. */
const checkSequence = ({ vaccine, after, touched }) => {
  vaccine.doses.forEach((dose, index) => {
    const previous = index > 0 ? vaccine.doses[index - 1].key : null;
    const current = after[dose.key];
    if (!previous || !current || !after[previous] || current.date > after[previous].date) return;
    const short = shortOf(vaccine);
    if (touched.has(dose.key)) throw invalid(`Must be after ${short} ${index} (${longDay(after[previous].date)}).`, `${dose.key}.date`);
    throw invalid(`Must be before ${short} ${index + 1} (${longDay(current.date)}).`, `${previous}.date`);
  });
};

/**
 * Throws the first broken rule as a 400 with the field it belongs to: baby details, then dose order,
 * then each changed dose, then dates within each vaccine. `before`/`after` are `{ baby, doses }`
 * states; `batchNumbers` lists each vaccine's known batch numbers.
 */
const checkEdit = ({ schedule, before, after, edit, today, batchNumbers }) => {
  if ("name" in edit.baby && !after.baby.name) throw invalid("Enter the baby's name.", "name");
  if (after.baby.dateOfBirth > today) throw invalid("This date is in the future.", "dateOfBirth");
  const bornChanged = after.baby.dateOfBirth !== before.baby.dateOfBirth;
  const touched = new Set(edit.doses.map((dose) => dose.doseKey));
  const checked = schedule.vaccines.filter((vaccine) => bornChanged || vaccine.doses.some((dose) => touched.has(dose.key)));
  for (const vaccine of checked) checkOrder({ vaccine, before: before.doses, after: after.doses, touched });
  for (const vaccine of schedule.vaccines) {
    for (const dose of vaccine.doses) {
      const state = after.doses[dose.key];
      if (!state) continue;
      const slot = schedule.slots.find((item) => item.key === dose.slot);
      if (touched.has(dose.key)) {
        checkDose({ key: dose.key, state, saved: before.doses[dose.key], vaccine, slot, baby: after.baby, today, batchNumbers });
      } else if (bornChanged && (state.date < after.baby.dateOfBirth || state.date < targetDate(after.baby.dateOfBirth, slot))) {
        throw invalid("A dose is dated before this birth date.", "dateOfBirth");
      }
    }
  }
  for (const vaccine of checked) checkSequence({ vaccine, after: after.doses, touched });
};

module.exports = { readEdit, applyEdit, checkEdit };
