"use strict";

// The 13th rule as dates: what is open on a given Manila day, and who is exempt.
const assert = require("assert");
const { bookingWindowOf, isWindowExempt } = require("../../services/bookingWindow/window");

const at = (day, time = "09:00") => new Date(`${day}T${time}:00+08:00`);
const is = (now, openThrough, nextMonthOpen, opensOn, monthKey) =>
  assert.deepStrictEqual(bookingWindowOf(now), { openThrough, nextMonthOpen, opensOn, monthKey });

is(at("2026-12-12", "23:59"), "2026-12-31", false, "2026-12-13", "2026-12");
is(at("2026-12-13", "00:00"), "2027-01-31", true, "2027-01-13", "2027-01");
is(at("2027-01-12"), "2027-01-31", false, "2027-01-13", "2027-01");
is(at("2027-01-13"), "2027-02-28", true, "2027-02-13", "2027-02");

assert.strictEqual(isWindowExempt({ source: "doctor_follow_up" }), true);
assert.strictEqual(isWindowExempt({ source: "auto_referral" }), true);
assert.strictEqual(isWindowExempt({ source: null }), false);
assert.strictEqual(isWindowExempt({}), false);

console.log("bookingWindow: all checks passed");
