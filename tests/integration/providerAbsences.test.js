"use strict";

// Time away for providers: admins mark the days, the mission form's doctor list
// says who is away on a date, and nothing about booking changes.
// Every person here is invented.

const { createChecker, startHarness, createUser, upcomingDateKey, finish } = require("./helpers/appointmentHarness");
const ProviderAbsence = require("../../models/ProviderAbsence");
const SystemLog = require("../../models/SystemLog");
const { dayKeyOf } = require("../../services/immunization/weeklyCalendar");

const shift = (key, days) => {
  const date = new Date(`${key}T12:00:00`);
  date.setDate(date.getDate() + days);
  return dayKeyOf(date);
};

const addChecks = async ({ request }, check, admin, doctor) => {
  const path = `/admin/providers/${doctor.user._id}/absences`;
  const add = (body, token = admin.token, target = path) => request(target, { method: "POST", token, body });
  const start = upcomingDateKey(2, 1);

  console.log("\nAdmins mark a provider's time away");
  const made = await add({ startDate: start, endDate: shift(start, 2), reason: "training" });
  check("an absence is added", made.status === 201 && made.body.absence?.startDate === start && made.body.absence.reason === "training", JSON.stringify(made.body));
  const one = await add({ startDate: shift(start, 10), reason: "leave" });
  check("one day is added when no end date is sent", one.status === 201 && one.body.absence.endDate === shift(start, 10));

  const listed = await request(path, { token: admin.token });
  check("both are listed, soonest first", listed.status === 200 && listed.body.absences.map((row) => row.startDate).join() === [start, shift(start, 10)].join());

  const refusals = [
    ["an end before the start", { startDate: start, endDate: shift(start, -1), reason: "leave" }],
    ["dates that are over", { startDate: "2020-01-01", endDate: "2020-01-02", reason: "leave" }],
    ["a reason outside the list", { startDate: shift(start, 20), reason: "sick with flu" }],
    ["no reason", { startDate: shift(start, 20) }],
    ["a date that is not real", { startDate: "2026-02-30", reason: "leave" }],
    ["more than a year", { startDate: shift(start, 20), endDate: shift(start, 400), reason: "leave" }],
    ["a free-text note", { startDate: shift(start, 20), reason: "other", note: "Synthetic note" }],
  ];
  for (const [name, body] of refusals) check(`${name} is refused`, (await add(body)).status === 400, name);
  check("an overlap with marked time away is refused", (await add({ startDate: shift(start, 1), reason: "other" })).status === 409);

  const adminTarget = await add({ startDate: start, reason: "leave" }, admin.token, `/admin/providers/${admin.user._id}/absences`);
  check("an admin account has no time away", adminTarget.status === 409);
  check("an unknown account is refused", (await add({ startDate: start, reason: "leave" }, admin.token, "/admin/providers/6a0000000000000000000000/absences")).status === 404);

  for (const role of ["doctor", "midwife", "bhw", "resident"]) {
    const other = await createUser(role);
    check(`a ${role} cannot list time away`, (await request(path, { token: other.token })).status === 403);
    check(`a ${role} cannot add time away`, (await add({ startDate: shift(start, 30), reason: "leave" }, other.token)).status === 403);
  }
  return { start, first: made.body.absence, single: one.body.absence };
};

const dutyChecks = async ({ request }, check, admin, doctor, marked) => {
  console.log("\nThe mission doctor list says who is away on a date");
  const onDay = await request(`/mission-doctors?date=${shift(marked.start, 1)}`, { token: admin.token });
  const row = onDay.body.doctors?.find((item) => item._id === String(doctor.user._id));
  check("the doctor is away inside the range", onDay.status === 200 && row?.away === true, JSON.stringify(onDay.body));
  check("the list does not say why", row && !("reason" in row) && !JSON.stringify(onDay.body).includes("training"));
  const offDay = await request(`/mission-doctors?date=${shift(marked.start, 5)}`, { token: admin.token });
  check("the doctor is not away outside it", offDay.body.doctors?.find((item) => item._id === String(doctor.user._id))?.away === false);
  check("no date means nobody is marked away", (await request("/mission-doctors", { token: admin.token })).body.doctors.every((item) => item.away === false));
  check("a bad date is refused", (await request("/mission-doctors?date=soon", { token: admin.token })).status === 400);
};

const removeChecks = async ({ request }, check, admin, doctor, marked, otherDoctor) => {
  console.log("\nAdmins remove time away");
  const path = (owner, id) => `/admin/providers/${owner.user._id}/absences/${id}`;
  check("another provider's path cannot remove it", (await request(path(otherDoctor, marked.single._id), { method: "DELETE", token: admin.token })).status === 404);
  const removed = await request(path(doctor, marked.single._id), { method: "DELETE", token: admin.token });
  check("it is removed", removed.status === 200 && !(await ProviderAbsence.exists({ _id: marked.single._id })));
  check("removing it again is not found", (await request(path(doctor, marked.single._id), { method: "DELETE", token: admin.token })).status === 404);
  check("a doctor cannot remove time away", (await request(path(doctor, marked.first._id), { method: "DELETE", token: otherDoctor.token })).status === 403);

  const logs = await SystemLog.find({ action: { $in: ["PROVIDER_ABSENCE_ADDED", "PROVIDER_ABSENCE_REMOVED"] } }).lean();
  check("adds and the removal are logged", logs.filter((log) => log.action === "PROVIDER_ABSENCE_ADDED").length === 2 && logs.filter((log) => log.action === "PROVIDER_ABSENCE_REMOVED").length === 1);
  check("the logs hold dates, not the reason", logs.every((log) => !JSON.stringify(log).includes("training") && !JSON.stringify(log).includes("leave")));
};

const run = async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    const admin = await createUser("admin");
    const doctor = await createUser("doctor");
    const otherDoctor = await createUser("doctor");
    const marked = await addChecks(harness, check, admin, doctor);
    await dutyChecks(harness, check, admin, doctor, marked);
    await removeChecks(harness, check, admin, doctor, marked, otherDoctor);
  } catch (error) {
    check("the run finished without a crash", false, error.stack);
  }
  await finish(harness, tally);
};

run();
