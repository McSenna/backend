"use strict";

// A resident who arrives without a booking joins today's line, once.

const { createChecker, startHarness, createUser, startOfToday, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");

const run = async ({ request }, check) => {
  await Appointment.init();
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const admin = await createUser("admin");
  const residents = [];
  for (let i = 0; i < 12; i += 1) residents.push(await createUser("resident"));
  const [first, second, third, fourth] = residents;
  await User.updateOne({ _id: residents[11].user._id }, { $set: { status: "pending" } });

  const add = (who, consultationType = "general_checkup", extra = {}, staff = doctor) =>
    request("/appointments/walk-in", { method: "POST", token: staff.token, body: { residentId: String(who.user._id), consultationType, description: "Test walk-in reason", ...extra } });
  const rowsOf = (who) => Appointment.find({ resident: who.user._id }).lean();

  console.log("\nAdding one");
  const added = await add(first);
  const [row] = await rowsOf(first);
  check("it is saved as a confirmed visit", added.status === 201 && row?.status === "confirmed" && row.source === "walk_in", JSON.stringify(added.body));
  check("today, already checked in", row && row.slotStart >= startOfToday() && Boolean(row.checkedInAt) && !row.missionSchedule);
  check("with a queue number", row?.queueNumber === 1);
  await new Promise((resolve) => setTimeout(resolve, 150));
  check("and audited", (await SystemLog.countDocuments({ action: "APPOINTMENT_WALK_IN_ADDED", resourceId: String(row?._id) })) === 1);

  const urgent = await add(second, "consultation", { level: "emergency" });
  check("an emergency walk-in carries its mark", urgent.status === 201 && (await rowsOf(second))[0].callPriority === "emergency", JSON.stringify(urgent.body));

  console.log("\nWho and what");
  check("another line's service is refused", (await add(third, "prenatal")).status === 403);
  check("a midwife adds prenatal", (await add(third, "prenatal", {}, midwife)).status === 201);
  check("immunization is refused", (await add(fourth, "immunization", {}, midwife)).status === 400);
  check("an admin cannot", (await add(fourth, "general_checkup", {}, admin)).status === 403);
  check("a resident cannot", (await add(fourth, "general_checkup", {}, fourth)).status === 403);
  check("an account not yet approved is refused", (await add(residents[11])).status === 404);

  console.log("\nNo second visit");
  const again = await add(first);
  check("the same service the same day is refused",
    again.status === 409 && again.body.code === "DUPLICATE_BOOKING" && again.body.message === "This resident already has a visit today for that service. Use the existing one.",
    JSON.stringify(again.body));
  const waiting = await Appointment.create({ resident: fourth.user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6, automaticReason: "resident_service_request", automationActiveKey: `request:${fourth.user._id}:general_checkup` });
  const claimed = await add(fourth);
  const theirs = await rowsOf(fourth);
  check("a waiting request becomes the walk-in", claimed.status === 201 && theirs.length === 1 && String(theirs[0]._id) === String(waiting._id) && theirs[0].status === "confirmed" && theirs[0].source === "walk_in", JSON.stringify(theirs));
  const both = await Promise.all([add(residents[4]), add(residents[4])]);
  check("two taps add one", both.map((r) => r.status).sort().join(",") === "201,409" && (await rowsOf(residents[4])).length === 1, JSON.stringify(both.map((r) => r.status)));

  console.log("\nFinding the resident");
  const find = (search, staff = doctor) => request("/appointments/walk-in/residents", { method: "POST", token: staff.token, body: { search } });
  const found = await find("resident");
  check("at most ten, name and age only", found.status === 200 && found.body.residents.length === 10 && Object.keys(found.body.residents[0]).sort().join(",") === "age,id,name", JSON.stringify(found.body.residents?.[0]));
  check("unapproved accounts are left out", !(await find(residents[11].user.fullname)).body.residents.some((r) => r.id === String(residents[11].user._id)));
  check("two letters at least", (await find("a")).status === 400);
  check("a pattern is searched as text", (await find(".*")).body.residents.length === 0);
  check("residents cannot search", (await find("resident", fourth)).status === 403);
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("run finished", false, error.stack);
  }
  await finish(harness, tally);
})();
