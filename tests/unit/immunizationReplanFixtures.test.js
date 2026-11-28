"use strict";
// The admin Immunization page's re-planning fixtures (redesign brief, section 5), checked
// against the real planner instead of a client copy: the page shows the backend's plan,
// never its own guess. Today is Mon 2026-11-16; only the birth doses are given.
const assert = require("node:assert/strict");
const { planNextVisit } = require("../../services/immunization/nextVisitPlan");
const { INITIAL_SCHEDULE } = require("../../services/immunization/scheduleDefinition");

const TODAY = "2026-11-16";
const THURSDAY = [4];
const FRIDAY = [5];
const given = (doseKey, administeredOn) => ({ doseKey, state: "administered", administeredOn });
const birthDoses = (dateOfBirth) => [given("bcg-1", dateOfBirth), given("hepb-1", dateOfBirth)];
const plan = (dateOfBirth, immunizationDays, records = birthDoses(dateOfBirth), schedule = INITIAL_SCHEDULE) =>
  planNextVisit({ dateOfBirth, schedule, records, today: TODAY, immunizationDays });
const doseNames = (result) => result.doses.map((dose) => `${dose.shortName} ${dose.doseNumber}`);
let failures = 0;
const row = (name, fn) => {
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures += 1;
    console.log(`  FAIL ${name}\n       ${error.message}`);
  }
};

console.log("\nRe-planning fixtures (today Mon 2026-11-16, birth doses given)");

row("Mika Reyes (2026-10-22) on Thursdays: Thu, Dec 3 with Penta 1, OPV 1, PCV 1", () => {
  const result = plan("2026-10-22", THURSDAY);
  assert.equal(result.date, "2026-12-03");
  assert.deepEqual(doseNames(result), ["Penta 1", "OPV 1", "PCV 1"]);
});

row("Mika Reyes on Fridays: Fri, Dec 4", () => {
  assert.equal(plan("2026-10-22", FRIDAY).date, "2026-12-04");
});

row("Liam Lobete (2026-11-02) on Thursdays: Thu, Dec 17 with Penta 1, OPV 1, PCV 1", () => {
  const result = plan("2026-11-02", THURSDAY);
  assert.equal(result.date, "2026-12-17");
  assert.deepEqual(doseNames(result), ["Penta 1", "OPV 1", "PCV 1"]);
});

row("Liam Lobete on Fridays: Fri, Dec 18", () => {
  assert.equal(plan("2026-11-02", FRIDAY).date, "2026-12-18");
});

row("a due date already past moves to the next immunization day from today, never earlier", () => {
  assert.equal(plan("2026-09-01", THURSDAY).date, "2026-11-19");
});

row("the gap counts from the previous dose's GIVEN date, not its due date (audit section 5)", () => {
  // Penta 1 given late on Jan 7; due by age on Jan 11 (10 weeks), Penta 2 waits for Jan 7 + 28 = Feb 4.
  const dob = "2026-11-02";
  const records = [...birthDoses(dob), given("penta-1", "2027-01-07"), given("opv-1", "2026-12-17"), given("pcv-1", "2026-12-17")];
  const result = plan(dob, THURSDAY, records);
  const penta = result.pending.find((dose) => dose.key === "penta-2");
  assert.equal(penta.dueOn, "2027-02-04");
});

row("months are calendar months clamped to month end, not 30-day blocks", () => {
  // Born Jan 31: the 9-month dose of a baby with everything earlier given falls on Oct 31.
  const dob = "2026-01-31";
  const keys = ["bcg-1", "hepb-1", "penta-1", "penta-2", "penta-3", "opv-1", "opv-2", "opv-3", "pcv-1", "pcv-2", "pcv-3", "ipv-1"];
  const records = keys.map((key) => given(key, dob));
  const mmr = planNextVisit({ dateOfBirth: dob, schedule: INITIAL_SCHEDULE, records, today: "2026-01-31", immunizationDays: THURSDAY })
    .pending.find((dose) => dose.key === "mmr-1");
  assert.equal(mmr.dueOn, "2026-10-31");
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exitCode = 1;
} else console.log("\nAll re-planning fixtures passed");
