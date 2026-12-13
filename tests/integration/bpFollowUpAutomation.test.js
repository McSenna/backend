"use strict";
// BP follow-up automation end to end (kape, 2026-12-10): who may open the controller, settings
// checks and audit, weekly booking, no duplicates under retries and races, stopping on a newer
// normal reading, older and unusable records, rollback on failure. Every person is invented and
// the threshold numbers are test-only. Runs on the in-memory replica set, never Atlas.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const Notification = require("../../models/Notification");
const SystemLog = require("../../models/SystemLog");
const Holiday = require("../../models/Holiday");
const State = require("../../models/BpFollowUpState");
const { initializeBpFollowUp } = require("../../services/bpFollowUp/initialize");
const { runBpFollowUpSweep, runForAccount } = require("../../services/bpFollowUp/runner");
const { startBpFollowUpInstantSync } = require("../../services/bpFollowUp/instantSync");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const ENV_KEY = "RESIDENT_WEB_ACCESS_ADMIN_ID";
const PATH = "/admin/appointment-automation/bp-follow-up";
const BROWSER = { Origin: "http://localhost:8081", "Sec-Fetch-Mode": "cors" };
const MOBILE = { "User-Agent": "okhttp/4.9.2", "X-Client-Platform": "mobile" };
const TEST_THRESHOLDS = {
  systolic: { low: { min: 50, max: 99 }, normal: { min: 100, max: 149 }, high: { min: 150, max: 300 } },
  diastolic: { low: { min: 30, max: 59 }, normal: { min: 60, max: 94 }, high: { min: 95, max: 200 } },
};

let serial = 0;
const account = (role, extra = {}) => {
  serial += 1;
  return User.create({
    fullname: `Synthetic person ${serial}`, email: `bpauto${serial}@maslogcare.test`, password: "SyntheticPassword123!", role,
    status: role === "resident" ? "approved" : "active", verified: true, gender: "female",
    dateOfBirth: new Date("1980-01-01"), address: "Test address", ...extra,
  });
};
const call = (user, path, method = "GET", body) => {
  const headers = user.role === "resident" ? { Authorization: `Bearer ${h.tokenFor(user, "mobile")}`, ...MOBILE } : { ...h.asAdmin(user), ...BROWSER };
  return h.request(path, { method, headers, body });
};
const today = todayManila();
const dayAt = (day) => new Date(`${day}T09:00:00+08:00`);
const bhwId = new mongoose.Types.ObjectId();
// An encoded record (walk-in) for a master list identity, as the BHW form saves one.
const encoded = (masterResidentId, day, systolic, diastolic, extra = {}) =>
  MedicalRecord.collection.insertOne({
    masterResidentId, serviceType: "bp_checking", source: "walk_in", completedAt: new Date(`${day}T00:00:00Z`),
    serviceDetails: { systolic, diastolic }, assessment: "", deletedAt: null, createdBy: bhwId, createdAt: new Date(), updatedAt: new Date(), ...extra,
  });
const autoVisits = (resident, statuses = ["confirmed", "rescheduled", "processing"]) =>
  Appointment.find({ resident: resident._id, source: "auto_bp_follow_up", status: { $in: statuses } }).lean();
const stateOf = (resident) => State.findOne({ subjectKey: `user:${resident._id}` }).lean();
const save = (user, body) => call(user, PATH, "PUT", body);

const run = async () => {
  await h.setup();
  await Promise.all([Appointment, MedicalRecord, Notification, SystemLog, Holiday, State].map((model) => model.init()));
  await initializeBpFollowUp();
  const kape = await account("admin");
  const otherAdmin = await account("admin");
  const bhw = await account("bhw");
  const doctor = await account("doctor");
  process.env[ENV_KEY] = String(kape._id);

  // 1. Only the designated admin reaches the controller, reads included; refusals are audited.
  for (const [user, status] of [[otherAdmin, 403], [bhw, 403], [doctor, 403]]) {
    for (const [path, method] of [[PATH, "GET"], [PATH, "PUT"], [`${PATH}/patients`, "GET"]]) {
      assert.equal((await call(user, path, method, method === "PUT" ? { revision: 0 } : undefined)).status, status, `${user.role} ${method} ${path}`);
    }
  }
  const refused = await call(otherAdmin, PATH);
  assert.equal(refused.body.code, "APPOINTMENT_AUTOMATION_ADMIN_REQUIRED");
  assert.ok((await SystemLog.countDocuments({ action: "BP_FOLLOW_UP_ACCESS_DENIED" })) >= 4, "admin refusals are logged");
  assert.equal((await h.request(PATH)).status, 401, "no session, no access");
  assert.equal((await call(otherAdmin, "/immunization/schedule")).status, 403, "the immunization tab is Kape-only too");
  assert.equal((await call(otherAdmin, "/immunization/settings")).body.settings.impact, undefined, "other admins get the day only");
  const first = await call(kape, PATH);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual([first.body.settings.configured, first.body.settings.enabled, first.body.settings.thresholds], [false, false, null], "nothing invented");
  assert.deepEqual(first.body.settings.limits.measures.map((m) => [m.key, m.unit, m.min, m.max]), [["systolic", "mmHg", 50, 300], ["diastolic", "mmHg", 30, 200]]);

  // 2. Settings: refused with every reason, saved against a revision, audited once.
  const overlap = JSON.parse(JSON.stringify(TEST_THRESHOLDS));
  overlap.systolic.normal.min = 90;
  const bad = await save(kape, { enabled: true, thresholds: overlap, lookbackDays: 30, revision: 0 });
  assert.equal(bad.status, 400);
  assert.match(bad.body.fieldErrors["systolic.normal.min"], /overlap/);
  const incomplete = await save(kape, { enabled: true, thresholds: { systolic: TEST_THRESHOLDS.systolic }, revision: 0 });
  assert.equal(incomplete.status, 400, "half a set never saves");
  const saved = await save(kape, { enabled: false, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 0 });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.settings.revision, 1);
  assert.equal((await save(kape, { enabled: false, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 0 })).status, 409, "stale page");
  assert.equal((await save(kape, { enabled: false, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 1 })).body.settings.revision, 1, "same values write nothing");
  assert.equal(await SystemLog.countDocuments({ action: "BP_FOLLOW_UP_SETTINGS_CHANGED" }), 1);

  // Patients. Ana: high two days ago, account linked through the master list.
  const ana = await account("resident", { masterResidentId: "BPAUTO-ANA" });
  await encoded("BPAUTO-ANA", addDays(today, -2), 165, 85);
  const offSweep = await runBpFollowUpSweep();
  assert.equal(offSweep.skipped, true, "off: nothing is checked");
  assert.equal((await autoVisits(ana)).length, 0, "off: nothing is booked");

  // 3. On: week 1 is booked at the earliest open BP slot, with its notice, log and state.
  const on = await save(kape, { enabled: true, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 1 });
  assert.equal(on.body.settings.enabled, true);
  await runBpFollowUpSweep();
  let [visit] = await autoVisits(ana);
  assert.ok(visit, "a follow-up is booked");
  const visitDay = todayManila(visit.slotStart);
  assert.ok(visitDay >= addDays(today, 5) && visitDay <= addDays(today, 11), `week 1 of the reading, got ${visitDay}`);
  assert.ok(visit.immunizationSlotKey.startsWith("bp_checking:"), "same slot key as a resident booking");
  assert.equal(visit.status, "confirmed");
  assert.equal(visit.bpFollowUp.period, 1);
  assert.equal(visit.bpFollowUp.configRevision, 2);
  const notice = await Notification.findOne({ appointment: visit._id, type: "appointment_confirmed" }).lean();
  assert.ok(notice && !/\b(BP|blood|pressure|high|low)\b/i.test(`${notice.title} ${notice.body}`), "notice names no service or reading");
  const bookedLog = await SystemLog.findOne({ action: "BP_FOLLOW_UP_BOOKED", resourceId: String(visit._id) }).lean();
  assert.ok(bookedLog && bookedLog.role === "system" && !JSON.stringify(bookedLog.metadata).includes("165"), "logged without the reading");
  assert.equal((await stateOf(ana)).state, "scheduled");
  assert.equal((await stateOf(ana)).result, "high");

  // 4. Retries and races never double a week.
  await Promise.all([runBpFollowUpSweep(), runForAccount(ana._id), runForAccount(ana._id), runForAccount(ana._id)]);
  assert.equal((await autoVisits(ana)).length, 1, "one follow-up after concurrent runs");
  const bea = await account("resident", { masterResidentId: "BPAUTO-BEA" });
  await encoded("BPAUTO-BEA", addDays(today, -1), 120, 50);
  await Promise.all(Array.from({ length: 5 }, () => runForAccount(bea._id)));
  assert.equal((await autoVisits(bea)).length, 1, "five racing first runs book once (low reading)");
  assert.equal((await stateOf(bea)).result, "low");

  // 5. An older record typed in later never replaces the newer one; unusable newer ones are skipped.
  await encoded("BPAUTO-ANA", addDays(today, -20), 120, 80);
  await encoded("BPAUTO-ANA", addDays(today, -1), 70, 90);
  await runForAccount(ana._id);
  assert.equal((await autoVisits(ana)).length, 1, "still the one follow-up");
  assert.equal((await stateOf(ana)).skippedNewer, 1, "the reversed newer reading is skipped and counted");

  // 6. A newer normal reading stops it: cancelled by the system, kept, resident told.
  await encoded("BPAUTO-ANA", today, 120, 80);
  await runBpFollowUpSweep();
  assert.equal((await autoVisits(ana)).length, 0);
  const stopped = await Appointment.findById(visit._id).lean();
  assert.equal(stopped.status, "cancelled");
  assert.equal(stopped.bpFollowUp.key, null, "the week can be booked again later");
  assert.deepEqual(stopped.statusHistory.map((entry) => entry.status), ["confirmed", "cancelled"], "history kept");
  assert.ok(await Notification.findOne({ appointment: visit._id, type: "appointment_cancelled" }).lean());
  assert.ok(await SystemLog.findOne({ action: "BP_FOLLOW_UP_CANCELLED", resourceId: String(visit._id) }).lean());
  assert.equal((await stateOf(ana)).state, "normal");

  // 7. A visit the resident booked covers the follow-up; a cancelled week is respected.
  const cara = await account("resident", { masterResidentId: "BPAUTO-CARA" });
  await encoded("BPAUTO-CARA", addDays(today, -2), 170, 100);
  const manualStart = dayAt(addDays(today, 3));
  await Appointment.create({ resident: cara._id, consultationType: "bp_checking", status: "confirmed", ageTier: 6, prioritySortKey: 6, slotStart: manualStart, slotEnd: new Date(manualStart.getTime() + 600000), immunizationSlotKey: `bp_checking:${manualStart.toISOString()}` });
  await runForAccount(cara._id);
  assert.equal((await autoVisits(cara)).length, 0, "no second visit");
  assert.equal((await stateOf(cara)).state, "covered");
  const [beaVisit] = await autoVisits(bea);
  const cancelled = await call(bea, `/appointments/${beaVisit._id}/cancel`, "PATCH", { reason: "Away that week" });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  await runForAccount(bea._id);
  assert.equal((await autoVisits(bea)).length, 0, "not rebooked the same week");
  assert.equal((await stateOf(bea)).state, "resident_cancelled");

  // 8. Weekly: a missed week stays open and holds the next one until it is closed.
  const dee = await account("resident", { masterResidentId: "BPAUTO-DEE" });
  await encoded("BPAUTO-DEE", addDays(today, -3), 160, 80);
  await runForAccount(dee._id);
  const [week1] = await autoVisits(dee);
  const nextWeek = { now: new Date(`${addDays(todayManila(week1.slotStart), 1)}T07:00:00+08:00`) };
  assert.equal((await runForAccount(dee._id, nextWeek)).state, "has_open_appointment");
  assert.equal((await autoVisits(dee)).length, 1, "no second open appointment");
  await Appointment.updateOne({ _id: week1._id }, { $set: { status: "completed" } });
  await runForAccount(dee._id, nextWeek);
  const series = await Appointment.find({ resident: dee._id, source: "auto_bp_follow_up" }).sort({ slotStart: 1 }).lean();
  assert.deepEqual(series.map((row) => row.bpFollowUp.period), [1, 2], "one visit per week, never an open-ended series");

  // A request for any other service counts too; cancelling it lets the follow-up book.
  const kim = await account("resident", { masterResidentId: "BPAUTO-KIM" });
  await encoded("BPAUTO-KIM", addDays(today, -2), 170, 100);
  const queuedCheckup = await Appointment.create({ resident: kim._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6 });
  assert.equal((await runForAccount(kim._id)).state, "has_open_appointment");
  assert.equal((await autoVisits(kim)).length, 0);
  assert.equal((await stateOf(kim)).state, "has_open_appointment", "listed for the administrator");
  await Appointment.updateOne({ _id: queuedCheckup._id }, { $set: { status: "cancelled" } });
  assert.equal((await runForAccount(kim._id)).state, "scheduled");

  // 9. Thresholds decide: widened normal cancels, restored books again.
  const wide = JSON.parse(JSON.stringify(TEST_THRESHOLDS));
  wide.systolic.normal.max = 179;
  wide.systolic.high.min = 180;
  await save(kape, { enabled: true, thresholds: wide, lookbackDays: 30, revision: 2 });
  await runForAccount(cara._id);
  const eve = await account("resident", { masterResidentId: "BPAUTO-EVE" });
  await encoded("BPAUTO-EVE", addDays(today, -2), 160, 80);
  await runForAccount(eve._id);
  assert.equal((await autoVisits(eve)).length, 0, "160 is normal under the new set");
  await save(kape, { enabled: true, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 3 });
  await runForAccount(eve._id);
  assert.equal((await autoVisits(eve)).length, 1, "booked under the restored set");
  assert.equal((await autoVisits(eve))[0].bpFollowUp.configRevision, 4);

  // 10. Off keeps booked visits and books nothing new.
  await save(kape, { enabled: false, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 4 });
  const fay = await account("resident", { masterResidentId: "BPAUTO-FAY" });
  await encoded("BPAUTO-FAY", addDays(today, -2), 160, 80);
  await runForAccount(fay._id);
  assert.equal((await autoVisits(fay)).length, 0);
  assert.equal((await autoVisits(eve)).length, 1, "already booked visits stay");
  await save(kape, { enabled: true, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 5 });

  // 11. Too old, no account, holiday weeks and a failed write.
  const gia = await account("resident", { masterResidentId: "BPAUTO-GIA" });
  await encoded("BPAUTO-GIA", addDays(today, -45), 170, 100);
  await encoded("BPAUTO-NOACCOUNT", addDays(today, -2), 170, 100);
  await runBpFollowUpSweep();
  assert.equal((await autoVisits(gia)).length, 0, "outside the 30-day window");
  assert.equal((await State.findOne({ subjectKey: "master:BPAUTO-NOACCOUNT" }).lean()).state, "no_account");
  const hana = await account("resident", { masterResidentId: "BPAUTO-HANA" });
  await encoded("BPAUTO-HANA", addDays(today, -2), 170, 100);
  await Holiday.create({ name: "Test closure", startDate: addDays(today, 5), endDate: addDays(today, 10), createdBy: kape._id });
  await runForAccount(hana._id);
  const hanaVisits = await autoVisits(hana);
  const hanaState = await stateOf(hana);
  if (hanaVisits.length) assert.equal(todayManila(hanaVisits[0].slotStart), addDays(today, 11), "only the last day of the week is open");
  else assert.equal(hanaState.state, "no_open_slot", "the week's only open day is a Sunday");
  const ivy = await account("resident", { masterResidentId: "BPAUTO-IVY" });
  await encoded("BPAUTO-IVY", addDays(today, -2), 170, 100);
  const realCreate = Appointment.create;
  Appointment.create = async () => { throw new Error("Simulated write failure"); };
  const failedRun = await runForAccount(ivy._id);
  Appointment.create = realCreate;
  assert.equal(failedRun.state, "failed");
  assert.equal(await Appointment.countDocuments({ resident: ivy._id }), 0, "nothing half-written");
  assert.equal(await Notification.countDocuments({ recipient: ivy._id }), 0, "no notice for a rolled-back booking");
  assert.ok(await SystemLog.findOne({ action: "BP_FOLLOW_UP_FAILED" }).lean());
  assert.equal((await runForAccount(ivy._id)).state, "scheduled", "the next run books it");

  // 12. The change-stream watcher books within seconds of a saved record, with no sweep.
  const stopFeed = startBpFollowUpInstantSync();
  await new Promise((resolve) => setTimeout(resolve, 500));
  const jo = await account("resident", { masterResidentId: "BPAUTO-JO" });
  await new Promise((resolve) => setTimeout(resolve, 300));
  await encoded("BPAUTO-JO", addDays(today, -2), 170, 100);
  let fed = [];
  for (let attempt = 0; attempt < 50 && fed.length === 0; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    fed = await autoVisits(jo);
  }
  await stopFeed();
  assert.equal(fed.length, 1, "booked from the change stream");

  // 13. The panel list, for Kape only.
  const list = await call(kape, `${PATH}/patients?filter=attention`);
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.ok(list.body.patients.some((row) => row.id === "master:BPAUTO-NOACCOUNT" && row.hasAccount === false && row.reading?.systolic === 170));
  assert.ok(list.body.counts.scheduled >= 1);
  assert.equal((await call(kape, `${PATH}/patients?filter=nope`)).status, 400);
  assert.equal((await call(otherAdmin, `${PATH}/patients`)).status, 403);
  console.log("bpFollowUpAutomation: all checks passed");
};

run()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { delete process.env[ENV_KEY]; await h.teardown(); process.exit(process.exitCode || 0); });
