"use strict";

// Pure holiday rules: input checks, inclusive range edges in the app timezone,
// and how a holiday shows on the BP and prenatal calendar.
process.env.TZ = "Asia/Manila";

const { dayStartOf } = require("../../services/immunization/weeklyCalendar");
const { DAY_STATUS, describeDay } = require("../../services/regularSchedule/calendar");
const {
  covers,
  dayKeyOfDate,
  holidayClosedMessage,
  holidayCovering,
  parseHolidayInput,
  rangesOverlap,
} = require("../../services/holiday/holidayRules");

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
const thrown = (fn) => {
  try {
    fn();
    return null;
  } catch (error) {
    return error;
  }
};

const at = (day, time) => new Date(`${day}T${time}:00+08:00`);
// Fictional dates only. "Now" is Friday 2026-12-04 in Manila.
const NOW = at("2026-12-04", "10:00");
const CHRISTMAS = { name: "Christmas break", startDate: "2026-12-24", endDate: "2026-12-26" };

console.log("\nInput");
const single = parseHolidayInput({ name: "  Bonifacio   Day ", startDate: "2026-12-07" }, NOW);
check("a single date needs no end date", single.startDate === "2026-12-07" && single.endDate === "2026-12-07");
check("the name is trimmed and spaces collapsed", single.name === "Bonifacio Day");
const range = parseHolidayInput({ name: "Christmas break", startDate: "2026-12-24", endDate: "2026-12-26" }, NOW);
check("a range keeps both dates", range.startDate === "2026-12-24" && range.endDate === "2026-12-26");
check("a missing name is refused", /holiday name/.test(thrown(() => parseHolidayInput({ startDate: "2026-12-07" }, NOW))?.message ?? ""));
check("a name over 80 characters is refused", thrown(() => parseHolidayInput({ name: "x".repeat(81), startDate: "2026-12-07" }, NOW))?.statusCode === 400);
check("an impossible date is refused", /real date/.test(thrown(() => parseHolidayInput({ name: "Test", startDate: "2026-02-30" }, NOW))?.message ?? ""));
check("an end before the start is refused", /before the start/.test(thrown(() => parseHolidayInput({ name: "Test", startDate: "2026-12-10", endDate: "2026-12-09" }, NOW))?.message ?? ""));
check("a range over 31 days is refused", /up to 31 days/.test(thrown(() => parseHolidayInput({ name: "Test", startDate: "2026-12-10", endDate: "2027-01-10" }, NOW))?.message ?? ""));
check("exactly 31 days is accepted", parseHolidayInput({ name: "Test", startDate: "2026-12-10", endDate: "2027-01-09" }, NOW).endDate === "2027-01-09");
check("a holiday that already ended is refused", /already passed/.test(thrown(() => parseHolidayInput({ name: "Test", startDate: "2026-12-01", endDate: "2026-12-03" }, NOW))?.message ?? ""));
check("a holiday that ends today is accepted", parseHolidayInput({ name: "Test", startDate: "2026-12-01", endDate: "2026-12-04" }, NOW).endDate === "2026-12-04");
// 2026-12-04 00:30 in Manila is still 2026-12-03 in UTC: "today" must be the Manila day.
check("today is the Manila day, not the UTC day", parseHolidayInput({ name: "Test", startDate: "2026-12-04" }, at("2026-12-04", "00:30")).startDate === "2026-12-04");

console.log("\nRange edges, inclusive, in Asia/Manila");
check("the first day is covered", covers(CHRISTMAS, "2026-12-24"));
check("the last day is covered", covers(CHRISTMAS, "2026-12-26"));
check("the day before is not", !covers(CHRISTMAS, "2026-12-23"));
check("the day after is not", !covers(CHRISTMAS, "2026-12-27"));
check("00:00 on the first day falls on the holiday", dayKeyOfDate(at("2026-12-24", "00:00")) === "2026-12-24");
check("23:59 on the last day falls on the holiday", covers(CHRISTMAS, dayKeyOfDate(at("2026-12-26", "23:59"))));
check("00:00 the next morning does not", !covers(CHRISTMAS, dayKeyOfDate(at("2026-12-27", "00:00"))));
// 2026-12-23 20:00 UTC is already 2026-12-24 04:00 in Manila.
check("a UTC instant is read as its Manila day", covers(CHRISTMAS, dayKeyOfDate(new Date("2026-12-23T20:00:00Z"))));
check("holidayCovering finds the one that covers a day", holidayCovering([single, CHRISTMAS], "2026-12-25") === CHRISTMAS);
check("holidayCovering returns null between holidays", holidayCovering([single, CHRISTMAS], "2026-12-15") === null);
check("ranges sharing one day overlap", rangesOverlap(CHRISTMAS, { startDate: "2026-12-26", endDate: "2026-12-31" }));
check("back-to-back ranges do not overlap", !rangesOverlap(CHRISTMAS, { startDate: "2026-12-27", endDate: "2026-12-31" }));

console.log("\nMessage");
const message = holidayClosedMessage(CHRISTMAS, "2026-12-25");
check("the message names the day and the holiday", message.includes("Fri, Dec 25, 2026") && message.includes("Christmas break"), message);
check("the message says what to do", /choose another date/.test(message));

console.log("\nCalendar day");
const BP = "bp_checking";
const describe = (key, holiday, now = NOW) => describeDay({ categoryKey: BP, dayStart: dayStartOf(key), booked: [], now, holiday });
const holidayDay = describe("2026-12-24", CHRISTMAS);
check("a holiday weekday is listed as holiday", holidayDay.status === DAY_STATUS.HOLIDAY, holidayDay.status);
check("it offers no slots", holidayDay.openSlots === 0 && holidayDay.open.length === 0 && holidayDay.totalSlots === 0);
check("it carries the holiday name", holidayDay.holidayName === "Christmas break");
check("a holiday Sunday says holiday, not just closed", describe("2026-12-27", { ...CHRISTMAS, endDate: "2026-12-27" }).status === DAY_STATUS.HOLIDAY);
check("a past holiday stays past", describe("2026-12-24", CHRISTMAS, at("2026-12-28", "09:00")).status === DAY_STATUS.PAST);
check("the day after a holiday is open again", describe("2026-12-28", null).status === DAY_STATUS.OPEN);
check("a normal day carries no holiday name", !("holidayName" in describe("2026-12-28", null)));

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
