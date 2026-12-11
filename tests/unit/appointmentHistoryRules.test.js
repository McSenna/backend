"use strict";

// Appointment history report: who was in charge, who the patient is, and how a request's filters are read.
const { dayInChargeOf, inChargeOf, patientOf } = require("../../services/report/historyRules");
const { readHistoryQuery, manilaToday } = require("../../services/report/historyQuery");

let passed = 0;
let failed = 0;
const check = (name, condition, detail = "") => {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `: ${detail}` : ""}`);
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

// Invented test people only.
const doctor = { _id: "d1", fullname: "Test Doctor", role: "doctor" };
const midwife = { _id: "m1", fullname: "Test Midwife", role: "midwife" };
const bhw = { _id: "b1", fullname: "Test Health Worker", role: "bhw" };
const parent = { _id: "r1", fullname: "Test Parent", role: "resident" };

console.log("\nIn charge of one appointment");
const full = inChargeOf({ completedBy: midwife, assignedBy: doctor, missionCreatedBy: bhw });
check("the person who completed the visit comes first", full?.name === "Test Midwife" && full.basis === "completed");
const scheduled = inChargeOf({ completedBy: null, assignedBy: doctor, missionCreatedBy: bhw });
check("then whoever scheduled it", scheduled?.name === "Test Doctor" && scheduled.basis === "scheduled");
const mission = inChargeOf({ missionCreatedBy: doctor });
check("then whoever set up the mission day", mission?.basis === "mission" && mission.role === "doctor");
check("no staff reference means not recorded (null)", inChargeOf({ completedBy: null, assignedBy: null }) === null);
check("a deleted account (no name) is skipped", inChargeOf({ completedBy: { _id: "x", fullname: " " }, assignedBy: bhw })?.name === "Test Health Worker");

console.log("\nIn charge of a day");
const day = dayInChargeOf([
  { status: "completed", completedBy: midwife },
  { status: "completed", completedBy: midwife },
  { status: "confirmed", assignedBy: doctor },
  { status: "cancelled", assignedBy: bhw },
]);
check("busiest first, each person once", day.map((person) => person.name).join(",") === "Test Midwife,Test Doctor", JSON.stringify(day));
check("counts appointments per person", day[0].count === 2 && day[1].count === 1);
check("a cancelled visit's scheduler is not named when others worked", !day.some((person) => person.name === "Test Health Worker"));
const cancelledDay = dayInChargeOf([{ status: "declined", assignedBy: bhw }]);
check("a day with only cancelled visits still names its staff", cancelledDay.length === 1 && cancelledDay[0].name === "Test Health Worker");
check("a day with no staff references is empty", dayInChargeOf([{ status: "pending" }]).length === 0);

console.log("\nThe patient");
const child = patientOf({ resident: parent, childName: "Test Baby" });
check("an immunization visit names the child, with the parent beside", child.name === "Test Baby" && child.accountHolder === "Test Parent");
check("any other visit names the account holder", patientOf({ resident: parent }).name === "Test Parent");
check("a removed account reads as unknown (null)", patientOf({ resident: null }).name === null);
check("only a name leaves the server", Object.keys(patientOf({ resident: { ...parent, email: "a@b.test", phone: "0917" } })).join() === "name,accountHolder");

console.log("\nReading the filters");
const defaults = readHistoryQuery({});
const today = manilaToday();
check("no filters means every service up to today, page 1 of 25", defaults.from === "" && defaults.to === today && defaults.category === "" && defaults.page === 1 && defaults.limit === 25);
check("an end after today stops at today", readHistoryQuery({ to: "2999-01-01" }).to === today);
check("a start after today becomes a today-only range", (() => { const q = readHistoryQuery({ from: "2999-01-01", to: "2999-02-01" }); return q.from === today && q.to === today; })());
check("Manila's today is its own calendar day", manilaToday(new Date("2026-12-10T16:30:00Z")) === "2026-12-11" && manilaToday(new Date("2026-12-10T15:30:00Z")) === "2026-12-10");
const parsed = readHistoryQuery({ from: "2026-11-01", to: "2026-11-30", category: "immunization", page: "3", limit: "50" });
check("dates, service, page and size are kept", parsed.from === "2026-11-01" && parsed.to === "2026-11-30" && parsed.category === "immunization" && parsed.page === 3 && parsed.limit === 50);
check("'all' services means no service filter", readHistoryQuery({ category: "all" }).category === "");
check("an unknown page size falls back to 25", readHistoryQuery({ limit: "9999" }).limit === 25);
check("a bad page number falls back to 1", readHistoryQuery({ page: "-2" }).page === 1 && readHistoryQuery({ page: "abc" }).page === 1);
check("a malformed date is refused (400)", thrown(() => readHistoryQuery({ from: "11/26/2026" }))?.statusCode === 400);
check("an impossible date is refused (400)", thrown(() => readHistoryQuery({ to: "2026-02-30" }))?.statusCode === 400);
check("a start after the end is refused (400)", thrown(() => readHistoryQuery({ from: "2026-12-02", to: "2026-12-01" }))?.statusCode === 400);
check("an unknown service is refused (400)", thrown(() => readHistoryQuery({ category: "surgery" }))?.statusCode === 400);
check("a one-day range is allowed", readHistoryQuery({ from: "2026-11-26", to: "2026-11-26" }).from === "2026-11-26");

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
