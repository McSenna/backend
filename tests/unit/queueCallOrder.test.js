"use strict";

process.env.TZ = "Asia/Manila";

const { byCallOrder, isCallable, isCheckedInFor, rankCallOrder, withCallOrder } = require("../../services/queueCall/callOrder");
const { todayBounds } = require("../../utils/dateWindow");

let passed = 0;
let failed = 0;

const check = (name, condition, detail = "") => {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ""}`);
  }
};

const now = new Date("2026-12-14T10:00:00+08:00");
const bounds = todayBounds(now);
const at = (time, day = "2026-12-14") => new Date(`${day}T${time}:00+08:00`);

// Invented rows; birth dates only pick a priority group.
const visit = (id, { slot, checkedIn = null, status = "confirmed", dob = "1990-01-01", type = "general_checkup" }) => ({
  _id: id,
  consultationType: type,
  status,
  slotStart: at(slot),
  checkedInAt: checkedIn,
  resident: { fullname: `Test ${id}`, dateOfBirth: new Date(dob) },
});

console.log("\nWho may be called");
check("a visit checked in today may be called", isCallable(visit("a", { slot: "09:00", checkedIn: at("08:40") }), bounds));
check("a visit not checked in is passed over", !isCallable(visit("b", { slot: "09:00" }), bounds));
check(
  "a check-in from an earlier day does not count once the visit is moved",
  !isCheckedInFor(visit("c", { slot: "09:00", checkedIn: at("08:40", "2026-12-12") }), bounds)
);
check("the patient in the room is not waiting to be called", !isCallable(visit("d", { slot: "09:00", checkedIn: at("08:40"), status: "processing" }), bounds));
check("a cancelled visit is never called", !isCallable(visit("e", { slot: "09:00", checkedIn: at("08:40"), status: "cancelled" }), bounds));

console.log("\nStaff marks");
const marked = (row, level, day = "2026-12-14") => ({ ...row, callPriority: level, callPriorityDay: day });
const plain = visit("plain", { slot: "08:00", checkedIn: at("07:50"), dob: "2026-06-01" });
const urgent = marked(visit("urgent", { slot: "11:00", checkedIn: at("08:10") }), "priority");
const critical = marked(visit("critical", { slot: "12:00", checkedIn: at("09:59") }), "emergency");
const stale = marked(visit("stale", { slot: "07:00", checkedIn: at("06:50") }), "emergency", "2026-12-07");
check(
  "emergency, then priority, then age group and slot",
  [plain, stale, urgent, critical].sort(byCallOrder(now)).map((row) => row._id).join() === "critical,urgent,plain,stale"
);

console.log("\nCall order");
const adultEarly = visit("adult-early", { slot: "08:00", checkedIn: at("07:50") });
const adultLate = visit("adult-late", { slot: "11:00", checkedIn: at("08:10") });
const seniorLate = visit("senior-late", { slot: "11:30", checkedIn: at("09:55"), dob: "1950-03-03" });
const infant = visit("infant", { slot: "12:00", checkedIn: at("09:58"), dob: "2026-06-01" });
const order = [adultLate, seniorLate, adultEarly, infant].sort(byCallOrder(now)).map((row) => row._id);
check("priority group first: infant, then senior, then adults", order.join() === "infant,senior-late,adult-early,adult-late", order.join());

const child = { ...visit("baby", { slot: "11:45", checkedIn: at("09:00") }), childDateOfBirth: new Date("2026-08-01") };
check("an immunization ranks by the child's age, not the parent's", [adultEarly, child].sort(byCallOrder(now))[0]._id === "baby");

const lateArrival = visit("late-arrival", { slot: "08:30", checkedIn: at("09:59") });
const rejoined = [adultLate, lateArrival].sort(byCallOrder(now)).map((row) => row._id);
check("a skipped patient who checks in late rejoins at their slot, not the back", rejoined[0] === "late-arrival", rejoined.join());

console.log("\nRanks for the staff schedule");
const ranks = rankCallOrder([adultEarly, visit("absent", { slot: "07:30" }), seniorLate], bounds, now);
check("only checked-in visits get a rank", ranks.size === 2 && !ranks.has("absent"));
check("rank 1 is the next to be called", ranks.get("senior-late") === 1 && ranks.get("adult-early") === 2);

const bp = visit("bp", { slot: "08:00", checkedIn: at("07:40"), type: "bp_checking" });
const shown = withCallOrder([adultEarly, bp, seniorLate], bounds, now);
check("each line is ranked on its own", shown.find((row) => row._id === "bp").callRank === 1);
check("birth dates read for ranking are not sent with the schedule", shown.every((row) => row.resident.dateOfBirth === undefined && !("childDateOfBirth" in row)));
check("names stay on the schedule", shown[0].resident.fullname === "Test adult-early");

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
