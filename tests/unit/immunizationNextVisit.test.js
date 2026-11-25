"use strict";
// The next immunization visit follows the baby's age and the gap since the
// previous dose of each vaccine, never the day a record was entered.
const assert = require("node:assert/strict");
const { planNextVisit, nextImmunizationDay } = require("../../services/immunization/nextVisitPlan");
const { INITIAL_SCHEDULE } = require("../../services/immunization/scheduleDefinition");

const MON_FRI = [1, 2, 3, 4, 5];
const given = (doseKey, administeredOn) => ({ doseKey, state: "administered", administeredOn });
const plan = (dateOfBirth, records, today, immunizationDays = MON_FRI) =>
  planNextVisit({ dateOfBirth, schedule: INITIAL_SCHEDULE, records, today, immunizationDays });
const keysOf = (visit) => visit.doses.map((dose) => dose.key);
const ALL_BEFORE_MMR = [
  ["bcg-1", "2026-09-01"], ["hepb-1", "2026-09-01"],
  ["penta-1", "2026-10-13"], ["opv-1", "2026-10-13"], ["pcv-1", "2026-10-13"],
  ["penta-2", "2026-11-10"], ["opv-2", "2026-11-10"], ["pcv-2", "2026-11-10"],
  ["penta-3", "2026-12-08"], ["opv-3", "2026-12-08"], ["pcv-3", "2026-12-08"], ["ipv-1", "2026-12-08"],
].map(([key, on]) => given(key, on));

// Case 1: birth doses only; the 6-week visit holds every 6-week dose.
let visit = plan("2026-09-01", [given("bcg-1", "2026-09-01"), given("hepb-1", "2026-09-01")], "2026-09-01");
assert.equal(visit.date, "2026-10-13");
assert.deepEqual(keysOf(visit), ["penta-1", "opv-1", "pcv-1"], "one visit, schedule order");
assert.deepEqual(visit.doses.map((dose) => `${dose.shortName} ${dose.doseNumber}`), ["Penta 1", "OPV 1", "PCV 1"]);

// Case 2: given and recorded on 10-13: the 10-week visit, not one week later.
const sixWeeks = ["bcg-1", "hepb-1"].map((key) => given(key, "2026-09-01")).concat(["penta-1", "opv-1", "pcv-1"].map((key) => given(key, "2026-10-13")));
visit = plan("2026-09-01", sixWeeks, "2026-10-13");
assert.equal(visit.date, "2026-11-10");
assert.deepEqual(keysOf(visit), ["penta-2", "opv-2", "pcv-2"]);

// Case 3: a late starter is old enough, so the 4-week interval decides.
const lateStarter = [given("bcg-1", "2026-05-01"), given("hepb-1", "2026-05-01")].concat(["penta-1", "opv-1", "pcv-1", "ipv-1"].map((key) => given(key, "2026-11-25")));
visit = plan("2026-05-01", lateStarter, "2026-11-25");
assert.equal(visit.date, "2026-12-23");
assert.deepEqual(keysOf(visit), ["penta-2", "opv-2", "pcv-2"]);

// Case 4: given 10-13 but entered Fri 11-20: the 11-10 due date passed, and Friday is an immunization day here, so that day.
visit = plan("2026-09-01", sixWeeks, "2026-11-20");
assert.equal(visit.date, "2026-11-20");
assert.deepEqual(keysOf(visit), ["penta-2", "opv-2", "pcv-2"]);

// Case 5: MMR 1 and IPV 2 at 9 months: MMR 2 at 12 months.
const nineMonths = [...ALL_BEFORE_MMR, given("mmr-1", "2027-06-01"), given("ipv-2", "2027-06-01")];
visit = plan("2026-09-01", nineMonths, "2027-06-01");
assert.equal(visit.date, "2027-09-01");
assert.deepEqual(keysOf(visit), ["mmr-2"]);

// Case 6: every dose given: nothing to book.
assert.equal(plan("2026-09-01", [...nineMonths, given("mmr-2", "2027-09-01")], "2027-09-01"), null);

// Dose 3 is never pending before dose 2.
visit = plan("2026-09-01", sixWeeks, "2026-10-13");
assert.ok(!visit.pending.some((dose) => dose.key === "penta-3"), "only the next dose of each vaccine");

// The given date counts, not the day it was entered: same plan on any later entry day before the due date.
assert.equal(plan("2026-09-01", sixWeeks, "2026-10-30").date, "2026-11-10");

// A due date on a non-immunization day moves to the next one; a past one goes to today or the next one after it.
assert.equal(nextImmunizationDay("2026-11-21", MON_FRI), "2026-11-23");
assert.equal(nextImmunizationDay("2026-11-23", MON_FRI), "2026-11-23");
assert.equal(nextImmunizationDay("2026-11-27", [4]), "2026-12-03");
assert.equal(plan("2026-09-01", sixWeeks, "2026-10-13", [4]).date, "2026-11-12", "Thursday-only clinics use the Thursday on or after");

// Calendar months, including month ends.
visit = plan("2026-01-31", [...ALL_BEFORE_MMR.map((row) => ({ ...row })), given("ipv-2", "2026-10-31")], "2026-10-01");
assert.ok(visit.pending.find((dose) => dose.key === "mmr-1").dueOn === "2026-10-31", "9 months after Jan 31 is Oct 31");

// A documented follow-up date is respected.
const deferred = [...sixWeeks, { doseKey: "penta-2", state: "deferred", followUpOn: "2026-11-24" }];
visit = plan("2026-09-01", deferred, "2026-10-13");
assert.equal(visit.date, "2026-11-10");
assert.deepEqual(keysOf(visit), ["opv-2", "pcv-2"], "the deferred dose waits for its follow-up");

// Every pending dose has an interval or age source; schedule values come from the schedule, not this module.
assert.ok(INITIAL_SCHEDULE.vaccines.filter((vaccine) => vaccine.doses.length > 1).every((vaccine) => vaccine.minIntervalDays === 28));

// The reported case (2026-11-25): born Sep 30, birth doses Oct 1, 6-week doses due Nov 11
// and never booked. Checked on Wednesday night, she goes to Thursday, the next day; checked on
// that Thursday, she goes to that Thursday, not a week later (kape, 2026-11-26).
const birthDosesLate = [given("bcg-1", "2026-10-01"), given("hepb-1", "2026-10-01")];
assert.equal(plan("2026-09-30", birthDosesLate, "2026-11-26", [4]).date, "2026-11-26", "an overdue check on a Thursday keeps that Thursday");
visit = plan("2026-09-30", birthDosesLate, "2026-11-25", [4]);
assert.equal(visit.date, "2026-11-26");
assert.deepEqual(keysOf(visit), ["penta-1", "opv-1", "pcv-1"]);
assert.ok(visit.doses.every((dose) => dose.dueOn === "2026-11-11"), "due at 42 days, from the birth date");

// The age boundary, day by day: before it the visit waits for the due day, on it the due
// day is the visit (when it is an immunization day), after it today or the next immunization day.
const birthOnly = [given("bcg-1", "2026-09-01"), given("hepb-1", "2026-09-01")];
assert.equal(plan("2026-09-01", birthOnly, "2026-10-12").date, "2026-10-13", "the day before: booked for the due day");
assert.equal(plan("2026-09-01", birthOnly, "2026-10-13").date, "2026-10-13", "on the due day: that day");
assert.equal(plan("2026-09-01", birthOnly, "2026-10-14").date, "2026-10-14", "a day late on an immunization day: that day");
assert.equal(plan("2026-09-01", birthOnly, "2026-11-12", [4]).date, "2026-11-12", "a late check on a Thursday: that Thursday");
assert.equal(plan("2026-09-01", birthOnly, "2026-11-13", [4]).date, "2026-11-19", "a late check on a Friday: the next Thursday");

// A leap-day birth: calendar months clamp to Feb 28 in a common year, and stay on the 29th in a leap year.
const leapNine = plan("2028-02-29", [...ALL_BEFORE_MMR.map((row) => ({ ...row }))], "2028-03-01");
assert.equal(leapNine.pending.find((dose) => dose.key === "mmr-1").dueOn, "2028-11-29", "9 months after Feb 29");
const leapYear = plan("2028-02-29", [...ALL_BEFORE_MMR, given("mmr-1", "2028-11-29"), given("ipv-2", "2028-11-29")], "2028-12-01");
assert.equal(leapYear.pending.find((dose) => dose.key === "mmr-2").dueOn, "2029-02-28", "12 months after Feb 29 is Feb 28");

// "Today" is the Manila calendar day whatever the server's zone: 23:59 Wednesday and
// 00:01 Thursday Manila fall either side of a UTC date that has not changed.
const { todayManila } = require("../../services/immunization/calendar");
assert.equal(todayManila(new Date("2026-11-25T15:59:00Z")), "2026-11-25");
assert.equal(todayManila(new Date("2026-11-25T16:01:00Z")), "2026-11-26");

console.log("Immunization next-visit planner: 6 brief cases, the reported case and boundary checks passed");
