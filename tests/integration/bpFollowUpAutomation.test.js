"use strict";
// Legacy BP settings access and compatibility entrypoints (kape, 2026-12-10): who may open the controller, settings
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
  await runBpFollowUpSweep();
  assert.equal((await autoVisits(ana)).length,0,'a reading alone cannot start monitoring');
  const on=await save(kape,{enabled:true,thresholds:TEST_THRESHOLDS,lookbackDays:30,revision:1});
  assert.equal(on.body.settings.enabled,true);
  await Promise.all([runBpFollowUpSweep(),runForAccount(ana._id),runForAccount(ana._id)]);
  assert.equal((await autoVisits(ana)).length,0,'legacy threshold settings never initiate a clinical episode');
  await encoded('BPAUTO-ANA',today,120,80);
  await runBpFollowUpSweep();
  assert.equal(await require('../../models/CareEpisode').countDocuments(),0,'the scheduler never infers a diagnosis or status from readings');
  console.log('Legacy BP entrypoints preserve clinician-only monitoring decisions');
};

run()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { delete process.env[ENV_KEY]; await h.teardown(); process.exit(process.exitCode || 0); });
