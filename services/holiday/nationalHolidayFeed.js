"use strict";

// Reads the public holiday feed (Nager.Date, https://date.nager.at) into the
// holiday rows MaslogCare stores. Pure, so unit tests can feed it fixtures.
//
// The feed is a convenience, not the law: for 2026 it listed Oct 31 (not in
// Proclamation No. 1006) and left out Nov 2 (All Souls' Day, which is in it).
// Staff hide a wrong date and add a missing one by hand; Eid'l Fitr and Eid'l
// Adha are proclaimed later each year and never appear here in advance.

const { dayStartOf } = require("../immunization/weeklyCalendar");

const NAME_MAX = 120;
const COUNTRY = "PH";

const DEFAULT_FEED_URL = "https://date.nager.at/api/v3/PublicHolidays/{year}/PH";

/** The feed address for a year; HOLIDAY_FEED_URL replaces it when the service moves. */
const feedUrlFor = (year, template = process.env.HOLIDAY_FEED_URL || DEFAULT_FEED_URL) =>
  template.replace("{year}", String(year));

const externalKeyOf = (dayKey) => `${COUNTRY}:${dayKey}`;

const isNationwide = (entry) => entry.global !== false && (!Array.isArray(entry.types) || entry.types.includes("Public"));

/**
 * One row per nationwide public holiday in `year`. Anything malformed, regional
 * or outside the year is dropped. Two names on one day are joined, so the day
 * is one row and one closure. Returns null when the answer is not a list at all,
 * so a broken response is never mistaken for "no holidays this year".
 */
const readNationalFeed = (data, year) => {
  if (!Array.isArray(data)) return null;
  const byDay = new Map();
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const dayKey = typeof entry.date === "string" ? entry.date.slice(0, 10) : "";
    const name = typeof entry.name === "string" ? entry.name.trim().replace(/\s+/g, " ") : "";
    if (!dayStartOf(dayKey) || !dayKey.startsWith(`${year}-`) || !name || !isNationwide(entry)) continue;
    const names = byDay.get(dayKey) ?? [];
    if (!names.includes(name)) names.push(name);
    byDay.set(dayKey, names);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dayKey, names]) => ({
      externalKey: externalKeyOf(dayKey),
      name: names.join(" and ").slice(0, NAME_MAX),
      startDate: dayKey,
      endDate: dayKey,
    }));
};

module.exports = { DEFAULT_FEED_URL, feedUrlFor, externalKeyOf, readNationalFeed };
