"use strict";
// Admin dashboard health summary: who may read it, counts on an empty database, people counted
// once across account and master list records, deleted and old records left out, the high blood
// pressure count only from the designated administrator's saved ranges, and nothing personal in
// the answer. Every person is invented and the thresholds are test-only.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const PreConsultation = require("../../models/PreConsultation");
const BpFollowUpSettings = require("../../models/BpFollowUpSettings");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const ENV_KEY = "RESIDENT_WEB_ACCESS_ADMIN_ID";
const PATH = "/admin/dashboard/health-summary";
const BROWSER = { Origin: "http://localhost:8081", "Sec-Fetch-Mode": "cors" };
const TEST_THRESHOLDS = {
  systolic: { low: { min: 50, max: 99 }, normal: { min: 100, max: 149 }, high: { min: 150, max: 300 } },
  diastolic: { low: { min: 30, max: 59 }, normal: { min: 60, max: 94 }, high: { min: 95, max: 200 } },
};

let serial = 0;
const account = (role, extra = {}) => {
  serial += 1;
  return User.create({
    fullname: `Synthetic person ${serial}`, email: `healthsum${serial}@maslogcare.test`, password: "SyntheticPassword123!", role,
    status: role === "resident" ? "approved" : "active", verified: true, gender: "female",
    dateOfBirth: new Date("1990-01-01"), address: "Test address", ...extra,
  });
};
const get = (user) => h.request(PATH, { headers: { ...h.asAdmin(user), ...BROWSER } });
const today = todayManila();
const staffId = new mongoose.Types.ObjectId();

const record = (serviceType, day, owner, extra = {}) =>
  MedicalRecord.collection.insertOne({
    serviceType, completedAt: new Date(`${day}T01:00:00Z`), assessment: "", deletedAt: null,
    createdBy: staffId, createdAt: new Date(), updatedAt: new Date(),
    ...(owner.resident ? { resident: owner.resident._id, source: "appointment" } : { masterResidentId: owner.master, source: "walk_in" }),
    ...extra,
  });
const bp = (day, owner, systolic, diastolic) => record("bp_checking", day, owner, { serviceDetails: { systolic, diastolic } });
const answer = (resident, allergies) =>
  PreConsultation.collection.insertOne({
    resident: resident._id, medicalHistory: { answer: "no", details: "" }, currentMedications: { answer: "no", details: "" },
    allergies: { answer: allergies, details: allergies === "yes" ? "Synthetic allergy detail" : "" }, completedAt: new Date(),
  });
const prenatalBooking = (resident, day, status) =>
  Appointment.collection.insertOne({
    resident: resident._id, consultationType: "prenatal", status, slotStart: new Date(`${day}T09:00:00+08:00`),
    ageTier: 3, prioritySortKey: 3, createdAt: new Date(), updatedAt: new Date(),
  });

const run = async () => {
  await h.setup();
  const kape = await account("admin");
  const otherAdmin = await account("admin");
  const doctor = await account("doctor");
  process.env[ENV_KEY] = String(kape._id);

  // 1. Admins only.
  assert.equal((await h.request(PATH)).status, 401);
  assert.equal((await get(doctor)).status, 403);

  // 2. Empty database: zeros everywhere, ranges not set for Kape, restricted for anyone else.
  const empty = await get(kape);
  assert.equal(empty.status, 200, JSON.stringify(empty.body));
  assert.deepEqual(empty.body.pregnancy, { visits: 0, patients: 0, upcomingAppointments: 0 });
  assert.deepEqual(empty.body.bloodPressure, { readings: 0, patients: 0, highRange: { status: "not_set" } });
  assert.deepEqual(empty.body.allergies, { yes: 0, unsure: 0, no: 0, notAnswered: 0 });
  assert.equal(empty.body.windowDays, 30);
  assert.deepEqual((await get(otherAdmin)).body.bloodPressure.highRange, { status: "restricted" });

  // 3. Prenatal: an account and its own master list identity are one person.
  const ana = await account("resident", { masterResidentId: "HS-ANA" });
  const bea = await account("resident");
  await record("prenatal", addDays(today, -3), { resident: ana });
  await record("prenatal", addDays(today, -10), { master: "HS-ANA" });
  await record("prenatal", addDays(today, -5), { master: "HS-NOACCOUNT" });
  await record("prenatal", addDays(today, -45), { resident: bea });
  await record("prenatal", addDays(today, -2), { resident: bea }, { deletedAt: new Date() });
  await prenatalBooking(ana, addDays(today, 7), "confirmed");
  await prenatalBooking(bea, today, "rescheduled");
  await prenatalBooking(bea, addDays(today, 3), "cancelled");
  await prenatalBooking(ana, addDays(today, -1), "confirmed");

  // 4. Blood pressure: the newest usable reading per person decides; unusable newer ones are skipped.
  const cora = await account("resident");
  const dina = await account("resident");
  const ella = await account("resident");
  await bp(addDays(today, -1), { resident: cora }, 160, 100);
  await bp(addDays(today, -8), { resident: cora }, 120, 80);
  await bp(addDays(today, -1), { resident: dina }, 120, 80);
  await bp(addDays(today, -8), { resident: dina }, 170, 100);
  await bp(addDays(today, -1), { resident: ella }, 80, 90);
  await bp(addDays(today, -4), { resident: ella }, 155, 70);
  await bp(addDays(today, -2), { master: "HS-FAY" }, 170, 90);
  await bp(addDays(today, -60), { master: "HS-OLD" }, 190, 120);

  // 5. Allergies: answers counted, details never; staff never counted.
  await answer(ana, "yes");
  await answer(bea, "yes");
  await answer(cora, "no");
  await answer(dina, "unsure");
  await answer(doctor, "yes");
  await account("resident", { preConsultationStatus: "required" });

  const restricted = await get(otherAdmin);
  assert.equal(restricted.status, 200);
  assert.deepEqual(restricted.body.pregnancy, { visits: 3, patients: 2, upcomingAppointments: 2 });
  assert.deepEqual(restricted.body.bloodPressure, { readings: 7, patients: 4, highRange: { status: "restricted" } });
  assert.deepEqual(restricted.body.allergies, { yes: 2, unsure: 1, no: 1, notAnswered: 1 });

  await BpFollowUpSettings.collection.insertOne({ _id: "bp_follow_up", enabled: false, thresholds: TEST_THRESHOLDS, lookbackDays: 30, revision: 1 });
  const ready = await get(kape);
  assert.deepEqual(ready.body.bloodPressure.highRange, { status: "ready", lookbackDays: 30, patientsWithReading: 4, high: 3 });
  assert.deepEqual((await get(otherAdmin)).body.bloodPressure.highRange, { status: "restricted" }, "other admins still get no ranges");

  // 6. Nothing personal leaves the server.
  const body = JSON.stringify(ready.body);
  for (const forbidden of ["Synthetic", "HS-", String(ana._id), "healthsum", "allergy detail"]) {
    assert.ok(!body.includes(forbidden), `answer contains ${forbidden}`);
  }
  console.log("adminHealthSummary: all checks passed");
};

run()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { delete process.env[ENV_KEY]; await h.teardown(); process.exit(process.exitCode || 0); });
