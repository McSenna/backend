"use strict";

const Holiday = require("../../models/Holiday");
const { HOLIDAY_SOURCES } = require("../../models/Holiday");
const logger = require("../../utils/logger");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { feedUrlFor, readNationalFeed } = require("./nationalHolidayFeed");

const DAY_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;

/** The feed's holidays for a year. Only a year number goes out: no user or patient data. */
const fetchFeed = async (year) => {
  const response = await fetch(feedUrlFor(year), {
    headers: { Accept: "application/json", "User-Agent": "MaslogCare-holiday-sync" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Holiday feed answered ${response.status}`);
  return response.json();
};

/**
 * Brings one year's national holidays in line with the feed. New days are
 * added, renamed days renamed, days the feed dropped removed. `hidden` is only
 * set on insert, so a day staff hid stays hidden. A failed or malformed answer
 * changes nothing, so an outage never reopens or closes a day.
 */
const syncYear = async (year, { fetcher = fetchFeed } = {}) => {
  const rows = readNationalFeed(await fetcher(year), year);
  if (!rows || !rows.length) throw new Error(`Holiday feed had no usable holidays for ${year}`);

  await Holiday.bulkWrite(
    rows.map((row) => ({
      updateOne: {
        filter: { externalKey: row.externalKey },
        update: {
          $set: { name: row.name, startDate: row.startDate, endDate: row.endDate, source: HOLIDAY_SOURCES.NATIONAL },
          $setOnInsert: { hidden: false, createdBy: null },
        },
        upsert: true,
      },
    }))
  );
  const { deletedCount } = await Holiday.deleteMany({
    source: HOLIDAY_SOURCES.NATIONAL,
    startDate: { $gte: `${year}-01-01`, $lte: `${year}-12-31` },
    externalKey: { $nin: rows.map((row) => row.externalKey) },
  });
  return { year, holidays: rows.length, removed: deletedCount };
};

/** This year and next, so bookings made weeks ahead in December see January's holidays. */
const syncNationalHolidays = async ({ now = new Date(), fetcher } = {}) => {
  const year = Number(calendarDayIn(now).slice(0, 4));
  const results = [];
  for (const target of [year, year + 1]) {
    try {
      results.push(await syncYear(target, { fetcher }));
    } catch (error) {
      results.push({ year: target, failed: true });
      logger.warn("National holiday sync failed", { year: target, errorName: error?.name, errorMessage: error?.message });
    }
  }
  return results;
};

/** Once at start-up, then daily. HOLIDAY_SYNC=off turns it off (tests, offline development). */
const startNationalHolidaySync = ({ intervalMs = DAY_MS } = {}) => {
  if (String(process.env.HOLIDAY_SYNC || "").toLowerCase() === "off") return () => {};
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      logger.info("National holiday sync", { results: await syncNationalHolidays() });
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
};

module.exports = { syncYear, syncNationalHolidays, startNationalHolidaySync };
