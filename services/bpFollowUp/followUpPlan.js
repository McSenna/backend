"use strict";

// Pure: what one patient's automation should look like now. The runner (reconcile.js) loads
// the inputs inside a per-patient lock and carries the answer out, so running it twice in a
// row changes nothing the second time.
const { INTERVAL_DAYS, SOURCE } = require("../../config/bpFollowUp");
const { classifyReading, needsFollowUp } = require("./classify");

const DAY_MS = 86400000;
const CANCELLABLE = Object.freeze(["confirmed", "rescheduled"]);

const dayNumber = (key) => Date.parse(`${key}T00:00:00Z`) / DAY_MS;
const dayKey = (number) => new Date(number * DAY_MS).toISOString().slice(0, 10);

/**
 * The follow-up week a reading taken on `anchorOn` is in today: week 1 starts 7 days after
 * the reading, week 2 starts 14 days after, and so on. Today is never past a week's first day,
 * so a missed week rolls onto the next one instead of booking into the past.
 */
const periodFor = (anchorOn, today) => {
  const elapsed = dayNumber(today) - dayNumber(anchorOn);
  const period = Math.max(1, Math.ceil(elapsed / INTERVAL_DAYS));
  const target = dayNumber(anchorOn) + period * INTERVAL_DAYS;
  return { period, targetOn: dayKey(target), lastOn: dayKey(target + INTERVAL_DAYS - 1) };
};

/** One key per patient, reading and week. The unique index on it is the last guard against a duplicate. */
const followUpKey = (residentId, recordId, period) => `${residentId}:${recordId}:${period}`;

const isTooOld = (readingOn, today, lookbackDays) => dayNumber(readingOn) < dayNumber(today) - lookbackDays;

/**
 * settings: the saved settings or null. latest: { recordId, readingOn, reading } or null.
 * upcoming: this account's active BP visits from today on, earliest first. keyed: the
 * appointment already holding this week's key, if any. Returns the state to record and the
 * one change to make (cancel or book), never both.
 */
const decideFollowUp = ({ settings, hasAccount, latest, today, upcoming = [], keyed = null, residentId = null }) => {
  if (!settings?.enabled) return { state: "off" };
  if (!latest) return { state: "no_reading" };

  const { result, bands } = classifyReading(latest.reading, settings.thresholds);
  const base = { result, bands, recordId: latest.recordId, readingOn: latest.readingOn, configRevision: settings.revision };

  if (result === "normal") {
    const cancel = upcoming.filter((row) => row.source === SOURCE && CANCELLABLE.includes(row.status)).map((row) => row._id);
    return { ...base, state: "normal", cancel };
  }
  if (!needsFollowUp(result)) return { ...base, state: "unclassifiable" };
  if (isTooOld(latest.readingOn, today, settings.lookbackDays)) return { ...base, state: "reading_too_old" };
  if (!hasAccount) return { ...base, state: "no_account" };

  // Any BP visit already booked from today on is the follow-up; a second one is never added.
  const [booked] = upcoming;
  if (booked) return { ...base, state: booked.source === SOURCE ? "scheduled" : "covered", appointmentId: booked._id };

  const week = periodFor(latest.readingOn, today);
  const key = followUpKey(residentId, latest.recordId, week.period);
  if (keyed?.status === "cancelled") return { ...base, state: "resident_cancelled", appointmentId: keyed._id, followUpOn: week.targetOn };
  if (keyed) return { ...base, state: "scheduled", appointmentId: keyed._id };
  return { ...base, state: "scheduled", book: { key, ...week } };
};

module.exports = { periodFor, followUpKey, decideFollowUp, isTooOld };
