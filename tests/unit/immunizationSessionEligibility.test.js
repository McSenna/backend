"use strict";
// A dose is due at a session when the baby's age ON the session day reaches the dose's age
// and, after an earlier dose of the same vaccine, the session is at least the minimum
// interval later (brief of 2026-11-28). Wednesday is the session day here (the brief's
// table); the setting itself defaults to Thursday. Birth doses are given in every row.
const assert = require("node:assert/strict");
const { dueDosesOn, planNextVisit } = require("../../services/immunization/nextVisitPlan");
const { INITIAL_SCHEDULE } = require("../../services/immunization/scheduleDefinition");

const WEDNESDAY = [3];
const TODAY = "2026-11-28";
const given = (doseKey, administeredOn) => ({ doseKey, state: "administered", administeredOn });
const birthDoses = (dateOfBirth) => [given("bcg-1", dateOfBirth), given("hepb-1", dateOfBirth)];
const due = (dateOfBirth, records, sessionDate) =>
  dueDosesOn({ dateOfBirth, records, sessionDate, schedule: INITIAL_SCHEDULE }).map((dose) => dose.key);
const plan = (dateOfBirth, records) =>
  planNextVisit({ dateOfBirth, schedule: INITIAL_SCHEDULE, records, today: TODAY, immunizationDays: WEDNESDAY });
const SIX_WEEKS = ["penta-1", "opv-1", "pcv-1"];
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

console.log("\nSession eligibility (Wednesday sessions, checked Sat 2026-11-28)");

row("Oct 21: six weeks exactly on Wed Dec 2 is still due that day", () => {
  const records = birthDoses("2026-10-21");
  assert.deepEqual(due("2026-10-21", records, "2026-12-02"), SIX_WEEKS);
  assert.deepEqual(due("2026-10-21", records, "2026-12-01"), [], "one day younger is not due");
  assert.equal(plan("2026-10-21", records).date, "2026-12-02");
});

row("Oct 20: six weeks on Tue Dec 1, booked Wed Dec 2", () => {
  const records = birthDoses("2026-10-20");
  assert.deepEqual(due("2026-10-20", records, "2026-12-02"), SIX_WEEKS);
  assert.equal(plan("2026-10-20", records).date, "2026-12-02");
});

row("Oct 22: six weeks on Thu Dec 3, too young on Dec 2, booked Dec 9", () => {
  const records = birthDoses("2026-10-22");
  assert.deepEqual(due("2026-10-22", records, "2026-12-02"), []);
  assert.deepEqual(due("2026-10-22", records, "2026-12-09"), SIX_WEEKS);
  assert.equal(plan("2026-10-22", records).date, "2026-12-09");
});

row("Mar 2: nine calendar months on Dec 2, MMR 1 booked Dec 2", () => {
  const series = ["penta", "opv", "pcv"].flatMap((vaccine) => [
    given(`${vaccine}-1`, "2026-04-13"), given(`${vaccine}-2`, "2026-05-11"), given(`${vaccine}-3`, "2026-06-08"),
  ]);
  const records = [...birthDoses("2026-03-02"), ...series, given("ipv-1", "2026-06-08")];
  assert.ok(!due("2026-03-02", records, "2026-12-01").includes("mmr-1"), "the day before nine months is too young");
  // IPV 2 at nine months stays in the seed until the midwife confirms the schedule (kape, 2026-11-28).
  assert.deepEqual(due("2026-03-02", records, "2026-12-02"), ["ipv-2", "mmr-1"]);
  assert.equal(plan("2026-03-02", records).date, "2026-12-02");
});

row("Sep 30: Penta 1 given late on Nov 25, the 4-week gap books Dec 23, not Dec 9", () => {
  const records = [...birthDoses("2026-09-30"), ...SIX_WEEKS.map((key) => given(key, "2026-11-25"))];
  assert.deepEqual(due("2026-09-30", records, "2026-12-09"), [], "ten weeks old but only two weeks since dose 1");
  assert.deepEqual(due("2026-09-30", records, "2026-12-16"), []);
  assert.deepEqual(due("2026-09-30", records, "2026-12-23"), ["penta-2", "opv-2", "pcv-2"]);
  assert.equal(plan("2026-09-30", records).date, "2026-12-23");
});

row("Sep 1: six-week doses never given, caught up at the next session", () => {
  const records = birthDoses("2026-09-01");
  assert.deepEqual(due("2026-09-01", records, "2026-12-02"), SIX_WEEKS);
  assert.equal(plan("2026-09-01", records).date, "2026-12-02");
});

row("doses due at the same age share one visit, and the visit lists exactly the due doses", () => {
  for (const [dateOfBirth, records] of [
    ["2026-10-21", birthDoses("2026-10-21")],
    ["2026-09-30", [...birthDoses("2026-09-30"), ...SIX_WEEKS.map((key) => given(key, "2026-11-25"))]],
  ]) {
    const visit = plan(dateOfBirth, records);
    assert.deepEqual(visit.doses.map((dose) => dose.key), due(dateOfBirth, records, visit.date));
  }
});

row("dates are calendar days only: a timestamp, which could shift a day across zones, is refused", () => {
  assert.throws(() => due("2026-10-21", birthDoses("2026-10-21"), "2026-12-02T23:59:00Z"), RangeError);
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exitCode = 1;
} else console.log("\nAll session eligibility checks passed");
