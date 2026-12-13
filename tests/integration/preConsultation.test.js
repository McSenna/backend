"use strict";

// The initial pre-consultation, end to end: a resident is asked after signing up,
// and an older account is asked while it has no medical record of its own; saving
// answers ends the reminder for good; staff are never asked and cannot write.
// Every person is invented.

process.env.EMAIL_PROVIDER = "mock";
const assert = require("node:assert/strict");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const PreConsultation = require("../../models/PreConsultation");
const SystemLog = require("../../models/SystemLog");
const MedicalRecord = require("../../models/MedicalRecord");
const { initializeResidentWebAccess } = require("../../services/residentWebAccess");
const { clearLoginAttempts } = require("../../middleware/rateLimiter");

const PASSWORD = "SyntheticPass123!";
const ANSWERS = {
  medicalHistory: { answer: "yes", details: "Synthetic condition for testing" },
  currentMedications: { answer: "no" },
  allergies: { answer: "unsure" },
};

const login = async (email, password = PASSWORD) => {
  clearLoginAttempts(email);
  const response = await h.request("/login", { method: "POST", headers: h.MOBILE, body: { email, password, clientPlatform: "mobile" } });
  assert.equal(response.status, 200, `sign-in for ${email}: ${h.json(response)}`);
  return response.body.token;
};
const as = (token) => ({ ...h.MOBILE, Authorization: `Bearer ${token}` });
const dashboard = (token) => h.request("/resident/dashboard", { headers: as(token) });
const save = (token, body) => h.request("/resident/pre-consultation", { method: "PUT", headers: as(token), body });

const person = (suffix, role, extra = {}) => ({
  fullname: `Synthetic ${suffix}`, email: `${suffix}@maslogcare.test`, password: PASSWORD, gender: "female",
  dateOfBirth: new Date("1990-01-01"), address: "Purok 1, Test", role, verified: true, ...extra,
});

const run = async () => {
  await h.setup();
  await initializeResidentWebAccess();
  await Promise.all([PreConsultation.init(), SystemLog.init()]);

  // A brand-new sign-up is marked at creation, before any review decides it.
  const signup = await h.register({ firstName: "Nobody", surname: "Known", dateOfBirth: "1993-03-03" });
  assert.equal(signup.response.status, 201, h.json(signup.response));
  assert.equal(signup.user.preConsultationStatus, "required", "sign-up asks for the form");
  await User.updateOne({ _id: signup.user._id }, { $set: { status: "approved", verified: true } });

  const first = await login(signup.email, "TestPass123!");
  const due = await dashboard(first);
  assert.equal(due.status, 200, h.json(due));
  assert.deepEqual(due.body.dashboard.preConsultation, { due: true }, "the dashboard reminds a new resident");
  assert.equal(typeof due.body.dashboard.statistics.upcomingAppointments, "number", "the dashboard still loads in full before the form is done");

  // Refusals change nothing.
  const missing = await save(first, { ...ANSWERS, allergies: undefined });
  assert.equal(missing.status, 422, h.json(missing));
  assert.ok(missing.body.fieldErrors?.allergies, "the unanswered question is named");
  const vague = await save(first, { ...ANSWERS, medicalHistory: { answer: "yes", details: " " } });
  assert.equal(vague.status, 422);
  assert.equal(await PreConsultation.countDocuments(), 0, "a refused save stores nothing");
  assert.deepEqual((await dashboard(first)).body.dashboard.preConsultation, { due: true }, "a refused save does not end the reminder");

  // Saving stores the answers on this account and ends the reminder.
  const saved = await save(first, { ...ANSWERS, resident: "000000000000000000000000" });
  assert.equal(saved.status, 200, h.json(saved));
  assert.equal(saved.body.preConsultation.status, "completed");
  assert.ok(!JSON.stringify(saved.body).includes("Synthetic condition"), "the reply carries no answers");
  const stored = await PreConsultation.findOne({ resident: signup.user._id }).lean();
  assert.ok(stored, "answers are stored under the signed-in resident, whatever the body says");
  assert.deepEqual(stored.medicalHistory, { answer: "yes", details: "Synthetic condition for testing" });
  assert.deepEqual(stored.currentMedications, { answer: "no", details: "" });
  assert.equal((await User.findById(signup.user._id).lean()).preConsultationStatus, "completed");

  // Logging out and back in keeps it done.
  assert.equal((await h.request("/logout", { method: "POST", headers: as(first), body: {} })).status, 200);
  const second = await login(signup.email, "TestPass123!");
  assert.deepEqual((await dashboard(second)).body.dashboard.preConsultation, { due: false }, "completion survives a new session");

  // A second save updates the same record and keeps the first completion time.
  const updated = await save(second, { ...ANSWERS, allergies: { answer: "yes", details: "Synthetic allergen" } });
  assert.equal(updated.status, 200, h.json(updated));
  const afterUpdate = await PreConsultation.find({ resident: signup.user._id }).lean();
  assert.equal(afterUpdate.length, 1, "one record per resident");
  assert.equal(afterUpdate[0].completedAt.toISOString(), stored.completedAt.toISOString());
  assert.equal(afterUpdate[0].allergies.details, "Synthetic allergen");

  // The audit trail says what happened, never the answers or the name.
  const logs = await SystemLog.find({ resource: "PreConsultation" }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(logs.map((log) => log.action), ["RECORD_CREATED", "RECORD_UPDATED"]);
  assert.ok(logs.every((log) => String(log.userId) === String(signup.user._id)));
  assert.ok(!JSON.stringify(logs).match(/Synthetic (condition|allergen)|Nobody/), "logs hold no health details or name");

  // An account from before the feature is asked while it has no medical record.
  const older = await User.create(person("older-resident", "resident", { status: "approved", masterResidentId: "MR-OLDER" }));
  await User.collection.updateOne({ _id: older._id }, { $unset: { preConsultationStatus: "" } });
  const olderToken = await login(older.email);
  const olderDue = async () => (await dashboard(olderToken)).body.dashboard.preConsultation.due;
  const visit = async (fields) =>
    (await MedicalRecord.collection.insertOne({ serviceType: "bp_checking", completedAt: new Date(), deletedAt: null, ...fields })).insertedId;
  assert.equal(await olderDue(), true, "an older resident with no record is prompted");

  // A baby's program record and a deleted record are not the resident's history.
  await visit({ masterResidentId: "MR-OLDER", immunizationBabyId: older._id, serviceType: "immunization" });
  await visit({ resident: older._id, deletedAt: new Date() });
  assert.equal(await olderDue(), true, "baby and deleted records do not end the reminder");

  // A record under their master list identity counts, and so does their own visit.
  const encoded = await visit({ masterResidentId: "MR-OLDER", source: "historical_masterlist" });
  assert.equal(await olderDue(), false, "a linked historical record ends the reminder");
  await MedicalRecord.collection.deleteOne({ _id: encoded });
  await visit({ resident: older._id });
  assert.equal(await olderDue(), false, "their own visit record ends the reminder");

  // A new sign-up who has not answered stays due even with a record.
  await visit({ resident: signup.user._id });
  await User.updateOne({ _id: signup.user._id }, { $set: { preConsultationStatus: "required" } });
  assert.deepEqual((await dashboard(second)).body.dashboard.preConsultation, { due: true }, "sign-up still asks");
  await User.updateOne({ _id: signup.user._id }, { $set: { preConsultationStatus: "completed" } });

  // Answering ends it for an older account too.
  const answering = await User.create(person("answering-resident", "resident", { status: "approved" }));
  const answeringToken = await login(answering.email);
  assert.equal((await save(answeringToken, ANSWERS)).status, 200);
  assert.deepEqual((await dashboard(answeringToken)).body.dashboard.preConsultation, { due: false }, "an answered form is not asked again");

  // Staff are never asked and cannot write a resident's form.
  for (const role of ["admin", "doctor", "midwife", "bhw"]) {
    const staff = await User.create(person(`staff-${role}`, role, { status: "active" }));
    assert.equal(staff.preConsultationStatus, "", `${role} accounts are not marked`);
    const token = await login(staff.email);
    assert.equal((await dashboard(token)).status, 403, `${role} has no resident dashboard`);
    assert.equal((await save(token, ANSWERS)).status, 403, `${role} cannot save a pre-consultation`);
  }

  assert.equal((await h.request("/resident/pre-consultation", { method: "PUT", headers: h.MOBILE, body: ANSWERS })).status, 401, "signed-out requests are refused");
  assert.equal(await PreConsultation.countDocuments(), 2, "no other record was written");

  console.log("Pre-consultation integration assertions passed");
};

run().then(() => h.teardown()).catch(async (error) => { console.error(error); await h.teardown(); process.exitCode = 1; });
