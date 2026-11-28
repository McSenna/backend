"use strict";
// When a baby's next immunization visit falls, from the age each dose needs and
// the gap since the previous dose of the same vaccine (kape, 2026-11-25). Pure:
// every value comes from the arguments, so fixed dates can be tested.
const { addDays, requireDate, targetDate } = require("./calendar");
const { getCategory } = require("../../config/consultationCategories");

/** The configured immunization weekdays (Date#getDay numbers). */
const configuredImmunizationDays = () => getCategory("immunization").serviceWeekdays;

/** `day` itself when it is an immunization day, otherwise the next one. */
const nextImmunizationDay = (day, immunizationDays) => {
  if (!immunizationDays?.length) throw new RangeError("No immunization days are configured.");
  let candidate = day;
  for (let step = 0; step < 7; step += 1) {
    if (immunizationDays.includes(requireDate(candidate).getUTCDay())) return candidate;
    candidate = addDays(candidate, 1);
  }
  throw new RangeError("Immunization days must be weekday numbers from 0 to 6.");
};

const isGiven = (record) => record?.state === "administered" && Boolean(record.administeredOn);
const latest = (...days) => days.filter(Boolean).sort().at(-1);

/**
 * For each vaccine, the first dose not yet given, with the day it is due: the later of
 * the age it needs and the previous dose's given date plus the vaccine's minimum interval.
 * A documented follow-up date also holds it back.
 */
const pendingDoses = (dateOfBirth, schedule, records) => {
  const recordOf = new Map(records.map((record) => [record.doseKey, record]));
  return schedule.vaccines.flatMap((vaccine) => {
    const index = vaccine.doses.findIndex((dose) => !isGiven(recordOf.get(dose.key)));
    if (index === -1) return [];
    const dose = vaccine.doses[index];
    const slot = schedule.slots.find((item) => item.key === dose.slot);
    const previous = index > 0 ? recordOf.get(vaccine.doses[index - 1].key) : null;
    const afterPrevious = previous && vaccine.minIntervalDays ? addDays(previous.administeredOn, vaccine.minIntervalDays) : null;
    return [{
      key: dose.key,
      vaccineKey: vaccine.key,
      shortName: vaccine.shortName || vaccine.name,
      doseNumber: index + 1,
      dueOn: latest(targetDate(dateOfBirth, slot), afterPrevious, recordOf.get(dose.key)?.followUpOn),
    }];
  });
};

/**
 * The doses a baby may get at one session: each vaccine's next dose whose age and
 * gap since the previous dose are both reached ON the session day, so a baby who
 * turns six weeks that very day still counts. Never today's or the record's date.
 */
const dueDosesOn = ({ dateOfBirth, records, sessionDate, schedule }) => {
  requireDate(sessionDate);
  return pendingDoses(dateOfBirth, schedule, records).filter((dose) => dose.dueOn <= sessionDate);
};

/**
 * The next visit: the earliest visit day among pending doses, holding every dose that
 * lands on it. A due date already past moves to today when today is an immunization day,
 * otherwise to the next one, never a week out (kape, 2026-11-26). Positions already past
 * or full roll on to the next immunization day when the visit is placed.
 * Returns null when every dose has been given.
 */
const planNextVisit = ({ dateOfBirth, schedule, records, today, immunizationDays = configuredImmunizationDays() }) => {
  const pending = pendingDoses(dateOfBirth, schedule, records).map((dose) => ({
    ...dose,
    visitOn: nextImmunizationDay(latest(dose.dueOn, today), immunizationDays),
  }));
  if (!pending.length) return null;
  const date = pending.map((dose) => dose.visitOn).sort()[0];
  return { date, doses: pending.filter((dose) => dose.visitOn === date), pending };
};

module.exports = { planNextVisit, dueDosesOn, nextImmunizationDay, configuredImmunizationDays, isGiven };
