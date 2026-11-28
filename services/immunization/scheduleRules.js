"use strict";
// What a vaccine schedule must look like before anyone books from it. Pure, so the admin
// editor, the deployment script and the unit tests share one set of rules. Messages name
// the age or vaccine, never a baby, because rejections are logged.
const { badRequest } = require("../../utils/AppError");
const { targetDate } = require("./calendar");

const KEY = /^[a-z0-9][a-z0-9-]{0,29}$/;
// A fixed birth date that ends a long month, so month offsets clamp the way real ones do.
const REFERENCE_BIRTH = "2026-01-31";
const LIMITS = Object.freeze({ slots: 20, vaccines: 30, doses: 10, maxDays: 3650, maxMonths: 120, maxIntervalDays: 365 });

const fail = (message) => {
  throw badRequest(message);
};

const label = (value, what, max) => {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) fail(`${what} is required.`);
  if (text.length > max) fail(`${what} must be ${max} characters or fewer.`);
  return text;
};

const optionalText = (value, what, max) => {
  if (value === undefined || value === null || value === "") return "";
  return label(value, what, max);
};

const wholeNumber = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

const cleanSlot = (slot) => {
  if (!slot || !KEY.test(slot.key ?? "")) fail("Each age needs a short key of lowercase letters, digits and hyphens.");
  const name = label(slot.label, "Each age's name", 40);
  const hasDays = slot.days !== undefined && slot.days !== null;
  const hasMonths = slot.months !== undefined && slot.months !== null;
  if (hasDays === hasMonths) fail(`"${name}" needs an age in days or in months, not both.`);
  if (hasDays && !wholeNumber(slot.days, 0, LIMITS.maxDays)) fail(`"${name}" must be a whole number of days from 0 to ${LIMITS.maxDays}.`);
  if (hasMonths && !wholeNumber(slot.months, 0, LIMITS.maxMonths)) fail(`"${name}" must be a whole number of months from 0 to ${LIMITS.maxMonths}.`);
  return hasDays ? { key: slot.key, label: name, days: slot.days } : { key: slot.key, label: name, months: slot.months };
};

const cleanVaccine = (vaccine, slotByKey, doseKeys) => {
  if (!vaccine || !KEY.test(vaccine.key ?? "")) fail("Each vaccine needs a short key of lowercase letters, digits and hyphens.");
  const name = label(vaccine.name, "Each vaccine's name", 80);
  const doses = Array.isArray(vaccine.doses) ? vaccine.doses : [];
  if (!doses.length || doses.length > LIMITS.doses) fail(`${name} needs 1 to ${LIMITS.doses} doses.`);
  const interval = vaccine.minIntervalDays;
  const hasInterval = interval !== undefined && interval !== null;
  if (hasInterval && !wholeNumber(interval, 0, LIMITS.maxIntervalDays)) fail(`The gap between ${name} doses must be 0 to ${LIMITS.maxIntervalDays} days.`);
  let previousAge = "";
  const cleanDoses = doses.map((dose, index) => {
    if (!dose || !KEY.test(dose.key ?? "") || doseKeys.has(dose.key)) fail(`Dose ${index + 1} of ${name} needs its own key.`);
    doseKeys.add(dose.key);
    const slot = slotByKey.get(dose.slot);
    if (!slot) fail(`Dose ${index + 1} of ${name} needs an age from the list.`);
    const age = targetDate(REFERENCE_BIRTH, slot);
    if (age < previousAge) fail(`Dose ${index + 1} of ${name} cannot come at a younger age than dose ${index}.`);
    previousAge = age;
    return { key: dose.key, label: label(dose.label, `The name of dose ${index + 1} of ${name}`, 40), slot: dose.slot };
  });
  return {
    key: vaccine.key,
    name,
    shortName: label(vaccine.shortName || name, `${name}'s short name`, 20),
    disease: optionalText(vaccine.disease, `What ${name} protects against`, 120),
    route: optionalText(vaccine.route, `How ${name} is given`, 60),
    ...(hasInterval && doses.length > 1 ? { minIntervalDays: interval } : {}),
    doses: cleanDoses,
  };
};

/** The schedule's ages and vaccines, trimmed and checked. Throws a 400 naming the first problem. */
const validateScheduleContent = ({ slots, vaccines }) => {
  if (!Array.isArray(slots) || !slots.length || slots.length > LIMITS.slots) fail(`A schedule needs 1 to ${LIMITS.slots} ages.`);
  if (!Array.isArray(vaccines) || !vaccines.length || vaccines.length > LIMITS.vaccines) fail(`A schedule needs 1 to ${LIMITS.vaccines} vaccines.`);
  const cleanSlots = slots.map(cleanSlot);
  const slotByKey = new Map(cleanSlots.map((slot) => [slot.key, slot]));
  if (slotByKey.size !== cleanSlots.length) fail("Two ages share the same key.");
  const vaccineKeys = new Set(vaccines.map((vaccine) => vaccine?.key));
  if (vaccineKeys.size !== vaccines.length) fail("Two vaccines share the same key.");
  const doseKeys = new Set();
  const cleanVaccines = vaccines.map((vaccine) => cleanVaccine(vaccine, slotByKey, doseKeys));
  return { slots: cleanSlots, vaccines: cleanVaccines };
};

/** Each dose's vaccine and position (dose 1, 2, ...), keyed by dose key. */
const dosePositions = (vaccines) =>
  new Map(vaccines.flatMap((vaccine) => vaccine.doses.map((dose, index) => [dose.key, `${vaccine.key}#${index}`])));

/**
 * A dose already recorded for a baby keeps its vaccine and its place in the series, so no
 * record is orphaned or renumbered. Only its age (and the names) may change.
 */
const assertRecordedDosesKept = (before, after, recordedKeys) => {
  const was = dosePositions(before);
  const now = dosePositions(after);
  for (const key of recordedKeys) {
    if (!was.has(key)) continue;
    if (now.get(key) !== was.get(key)) {
      const vaccine = before.find((item) => item.doses.some((dose) => dose.key === key));
      const number = vaccine.doses.findIndex((dose) => dose.key === key) + 1;
      fail(`Dose ${number} of ${vaccine.name} is already recorded for at least one baby, so it cannot be removed or moved. You can still change its age.`);
    }
  }
};

module.exports = { validateScheduleContent, assertRecordedDosesKept, SCHEDULE_LIMITS: LIMITS };
