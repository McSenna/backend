"use strict";

// BP follow-up automation, pure rules (kape, 2026-12-10): threshold checks, reading validity,
// classification, the weekly period and the decision. Threshold numbers below are test-only
// values chosen to exercise boundaries. They are not clinical ranges and appear nowhere in the app.
const assert = require("node:assert/strict");
const { readSettingsInput, thresholdErrors, readThresholds } = require("../../services/bpFollowUp/thresholdRules");
const { readingOf, classifyReading } = require("../../services/bpFollowUp/classify");
const { periodFor, followUpKey, decideFollowUp } = require("../../services/bpFollowUp/followUpPlan");

let passed = 0;
const check = (label, run) => {
  run();
  passed += 1;
  console.log(`  PASS  ${label}`);
};

const TEST_THRESHOLDS = {
  systolic: { low: { min: 50, max: 99 }, normal: { min: 100, max: 149 }, high: { min: 150, max: 300 } },
  diastolic: { low: { min: 30, max: 59 }, normal: { min: 60, max: 94 }, high: { min: 95, max: 200 } },
};
const copy = (value) => JSON.parse(JSON.stringify(value));
const fieldsOf = (errors) => errors.map((error) => error.field);

console.log("\nThreshold sets");
check("a complete, contiguous set has no errors", () => assert.deepEqual(thresholdErrors(readThresholds(TEST_THRESHOLDS)), []));
check("missing numbers are named one by one", () => {
  const errors = thresholdErrors(readThresholds({}));
  assert.equal(errors.length, 12);
  assert.match(errors[0].message, /^Enter the Systolic low minimum\.$/);
});
check("an overlap is refused with where to start", () => {
  const set = copy(TEST_THRESHOLDS);
  set.systolic.normal.min = 95;
  const [error] = thresholdErrors(readThresholds(set));
  assert.equal(error.field, "systolic.normal.min");
  assert.match(error.message, /overlap\. Start normal at 100\./);
});
check("a gap is refused with the readings it would leave out", () => {
  const set = copy(TEST_THRESHOLDS);
  set.diastolic.high.min = 98;
  const [error] = thresholdErrors(readThresholds(set));
  assert.equal(error.field, "diastolic.high.min");
  assert.match(error.message, /readings from 95 to 97 would have no range/);
});
check("a reversed band is refused", () => {
  const set = copy(TEST_THRESHOLDS);
  set.systolic.low = { min: 99, max: 60 };
  assert.ok(fieldsOf(thresholdErrors(readThresholds(set))).includes("systolic.low.max"));
});
check("decimals, text and values outside the form's range are refused", () => {
  const set = copy(TEST_THRESHOLDS);
  set.systolic.low.min = 49;
  set.diastolic.low.min = 30.5;
  set.diastolic.high.max = "200";
  const fields = fieldsOf(thresholdErrors(readThresholds(set)));
  assert.deepEqual(fields, ["systolic.low.min", "diastolic.low.min", "diastolic.high.max"]);
});
check("the save needs on/off and a whole-number window", () => {
  const { errors } = readSettingsInput({ thresholds: TEST_THRESHOLDS, lookbackDays: 0 });
  assert.deepEqual(fieldsOf(errors), ["enabled", "lookbackDays"]);
  assert.deepEqual(readSettingsInput({ enabled: true, thresholds: TEST_THRESHOLDS, lookbackDays: 30 }).errors, []);
});

console.log("\nReadings");
check("a whole reading is usable", () => assert.deepEqual(readingOf({ serviceDetails: { systolic: 120, diastolic: 80 } }), { ok: true, systolic: 120, diastolic: 80 }));
check("missing, text, impossible and reversed readings are not", () => {
  assert.equal(readingOf({ serviceDetails: { systolic: 120 } }).reason, "missing");
  assert.equal(readingOf({ serviceDetails: { systolic: "120", diastolic: 80 } }).reason, "malformed");
  assert.equal(readingOf({ serviceDetails: { systolic: 400, diastolic: 80 } }).reason, "out_of_limits");
  assert.equal(readingOf({ serviceDetails: { systolic: 80, diastolic: 90 } }).reason, "order");
  assert.equal(readingOf({}).reason, "missing");
});

console.log("\nClassification");
const classify = (systolic, diastolic) => classifyReading({ systolic, diastolic }, TEST_THRESHOLDS);
check("both normal is normal", () => assert.equal(classify(120, 80).result, "normal"));
check("band edges belong to exactly one band", () => {
  assert.equal(classify(99, 70).result, "low");
  assert.equal(classify(100, 70).result, "normal");
  assert.equal(classify(149, 94).result, "normal");
  assert.equal(classify(150, 70).result, "high");
  assert.equal(classify(120, 95).result, "high");
});
check("a decimal between two whole-number bands still has one band", () => assert.equal(classify(99.5, 70).bands.systolic, "low"));
check("one high number is high, one low number is low", () => {
  assert.deepEqual(classify(160, 80), { result: "high", bands: { systolic: "high", diastolic: "normal" } });
  assert.equal(classify(120, 50).result, "low");
});
check("one high and one low is low and high", () => assert.equal(classify(160, 55).result, "low_and_high"));
check("a number outside the saved bands is unclassifiable", () => {
  const set = copy(TEST_THRESHOLDS);
  set.systolic.high.max = 250;
  assert.equal(classifyReading({ systolic: 260, diastolic: 100 }, set).result, "unclassifiable");
});

console.log("\nWeekly periods");
check("week 1 starts 7 days after the reading", () => assert.deepEqual(periodFor("2026-12-01", "2026-12-02"), { period: 1, targetOn: "2026-12-08", lastOn: "2026-12-14" }));
check("on the week's first day that day is the target", () => assert.equal(periodFor("2026-12-01", "2026-12-08").targetOn, "2026-12-08"));
check("a missed week rolls onto the next, never into the past", () => assert.deepEqual(periodFor("2026-12-01", "2026-12-09"), { period: 2, targetOn: "2026-12-15", lastOn: "2026-12-21" }));
check("the key names patient, record and week", () => assert.equal(followUpKey("u1", "r1", 3), "u1:r1:3"));

console.log("\nDecisions");
const settings = { enabled: true, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 4 };
const latest = (systolic, diastolic, readingOn = "2026-12-01") => ({ recordId: "r1", readingOn, reading: { systolic, diastolic } });
const decide = (extra) => decideFollowUp({ settings, hasAccount: true, latest: latest(160, 80), today: "2026-12-02", residentId: "u1", ...extra });
check("off does nothing", () => assert.deepEqual(decide({ settings: { ...settings, enabled: false } }), { state: "off" }));
check("never configured does nothing", () => assert.deepEqual(decide({ settings: null }), { state: "off" }));
check("no usable reading books nothing", () => assert.deepEqual(decide({ latest: null }), { state: "no_reading" }));
check("high books week 1 with the settings revision", () => {
  const decision = decide({});
  assert.equal(decision.state, "scheduled");
  assert.deepEqual(decision.book, { key: "u1:r1:1", period: 1, targetOn: "2026-12-08", lastOn: "2026-12-14" });
  assert.equal(decision.configRevision, 4);
});
check("an upcoming automated follow-up is kept, never doubled", () => {
  const decision = decide({ upcoming: [{ _id: "a1", source: "auto_bp_follow_up", status: "confirmed" }] });
  assert.equal(decision.state, "scheduled");
  assert.equal(decision.book, undefined);
});
check("a visit the resident booked covers the follow-up", () => assert.equal(decide({ upcoming: [{ _id: "m1", source: null, status: "confirmed" }] }).state, "covered"));
check("a week the resident cancelled is respected", () => assert.equal(decide({ keyed: { _id: "a1", status: "cancelled" } }).state, "resident_cancelled"));
check("normal cancels only automated visits that have not started", () => {
  const upcoming = [
    { _id: "a1", source: "auto_bp_follow_up", status: "confirmed" },
    { _id: "a2", source: "auto_bp_follow_up", status: "processing" },
    { _id: "m1", source: null, status: "confirmed" },
  ];
  const decision = decide({ latest: latest(120, 80), upcoming });
  assert.equal(decision.state, "normal");
  assert.deepEqual(decision.cancel, ["a1"]);
});
check("a reading older than the window books nothing", () => assert.equal(decide({ latest: latest(160, 80, "2026-10-01") }).state, "reading_too_old"));
check("no usable account books nothing", () => assert.equal(decide({ hasAccount: false }).state, "no_account"));
check("an unclassifiable reading books nothing", () => {
  const narrow = copy(TEST_THRESHOLDS);
  narrow.systolic.high.max = 155;
  assert.equal(decide({ settings: { ...settings, thresholds: narrow } }).state, "unclassifiable");
});

console.log(`\nbpFollowUpRules: ${passed} checks passed`);
