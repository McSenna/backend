"use strict";

// Reading the public holiday feed: only nationwide public holidays of the
// asked year, one row per day, and a broken answer is never "no holidays".
process.env.TZ = "Asia/Manila";

const { feedUrlFor, readNationalFeed } = require("../../services/holiday/nationalHolidayFeed");

let passed = 0;
let failed = 0;
const check = (name, condition, detail = "") => {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

// Shaped like the feed's real answer for 2026 (fields trimmed).
const entry = (date, name, extra = {}) => ({ date, localName: name, name, countryCode: "PH", global: true, counties: null, types: ["Public"], ...extra });
const FEED = [
  entry("2026-12-25", "Christmas Day"),
  entry("2026-01-01", "New Year's Day"),
  entry("2026-08-31", "National Heroes Day"),
  entry("2026-06-24", "Regional day", { global: false, counties: ["PH-00"] }),
  entry("2026-03-01", "Bank closing", { types: ["Bank"] }),
  entry("2027-01-01", "Next year's New Year"),
  entry("2026-02-30", "Impossible date"),
  entry("2026-12-25", "Christmas Day"),
  entry("2026-12-31", "Last Day of The Year"),
  entry("2026-12-31", "Other name"),
  { date: "2026-05-01" },
  null,
];

console.log("\nReading a year");
const rows = readNationalFeed(FEED, 2026);
const keys = rows.map((row) => row.startDate);
check("keeps nationwide public holidays, earliest first", keys.join() === "2026-01-01,2026-08-31,2026-12-25,2026-12-31", keys.join());
check("each row is one day with a stable key", rows.every((row) => row.startDate === row.endDate && row.externalKey === `PH:${row.startDate}`));
check("drops regional and bank-only days", !keys.includes("2026-06-24") && !keys.includes("2026-03-01"));
check("drops another year's days", !rows.some((row) => row.startDate.startsWith("2027")));
check("drops an impossible date even in the right year", !keys.includes("2026-02-30"));
check("a repeated entry is one row", keys.filter((key) => key === "2026-12-25").length === 1);
check("two names on one day are joined", rows.find((row) => row.startDate === "2026-12-31").name === "Last Day of The Year and Other name");
check("an entry with no name is skipped", !keys.includes("2026-05-01"));

console.log("\nBroken answers");
check("an object instead of a list reads as null, not an empty year", readNationalFeed({ message: "error" }, 2026) === null);
check("an empty list reads as an empty year", Array.isArray(readNationalFeed([], 2026)) && readNationalFeed([], 2026).length === 0);

console.log("\nAddress");
check("the default address names the year and the Philippines", feedUrlFor(2027, "https://date.nager.at/api/v3/PublicHolidays/{year}/PH") === "https://date.nager.at/api/v3/PublicHolidays/2027/PH");
check("HOLIDAY_FEED_URL can point elsewhere", feedUrlFor(2027, "https://example.test/{year}") === "https://example.test/2027");

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
