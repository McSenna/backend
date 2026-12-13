"use strict";

// The doctor's view of submitted pre-consultations: who may read them, what the
// list carries, search, filters, paging, and the audit entry for opening one.
// Every person is invented.

process.env.EMAIL_PROVIDER = "mock";
const assert = require("node:assert/strict");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const PreConsultation = require("../../models/PreConsultation");
const SystemLog = require("../../models/SystemLog");
const { initializeResidentWebAccess } = require("../../services/residentWebAccess");

const person = (suffix, role, extra = {}) => ({
  fullname: `Synthetic ${suffix}`, email: `${suffix}@maslogcare.test`, password: "SyntheticPass123!", gender: "female",
  dateOfBirth: new Date("1990-01-01"), address: "Purok 1, Test", role, verified: true,
  status: role === "resident" ? "approved" : "active", ...extra,
});

const as = (user) => ({ ...h.MOBILE, Authorization: `Bearer ${h.tokenFor(user, "mobile")}` });
const search = (user, body = {}) => h.request("/doctor/pre-consultations/search", { method: "POST", headers: as(user), body });
const view = (user, id) => h.request("/doctor/pre-consultations/view", { method: "POST", headers: as(user), body: { id } });
const names = (response) => response.body.rows.map((row) => row.patientName);

const answer = (value, details = "") => ({ answer: value, details });
const form = async (resident, submitted, answers) =>
  PreConsultation.create({
    resident: resident._id,
    completedAt: new Date(submitted),
    medicalHistory: answer("no"),
    currentMedications: answer("no"),
    allergies: answer("no"),
    ...answers,
  });

const run = async () => {
  await h.setup();
  await initializeResidentWebAccess();
  await Promise.all([PreConsultation.init(), SystemLog.init()]);

  const [doctor, midwife, bhw, admin] = await Promise.all(
    ["doctor", "midwife", "bhw", "admin"].map((role) => User.create(person(`staff-${role}`, role)))
  );
  const [ana, ben, carla] = await Promise.all([
    User.create(person("Ana Reyes", "resident", { email: "ana@maslogcare.test" })),
    User.create(person("Ben Cruz", "resident", { email: "ben@maslogcare.test", gender: "male" })),
    User.create(person("Carla Reyes", "resident", { email: "carla@maslogcare.test" })),
    User.create(person("No Form", "resident", { email: "noform@maslogcare.test" })),
  ]);

  const empty = await search(doctor);
  assert.equal(empty.status, 200, h.json(empty));
  assert.deepEqual(empty.body.rows, []);
  assert.equal(empty.body.total, 0);
  assert.deepEqual(empty.body.counts, { all: 0, conditions: 0, medicines: 0, allergies: 0, unsure: 0 });

  const anaForm = await form(ana, "2026-01-01T02:00:00Z", {
    medicalHistory: answer("yes", "Synthetic hypertension note"),
    allergies: answer("unsure"),
  });
  await form(ben, "2026-01-02T02:00:00Z", {});
  await form(carla, "2026-01-03T02:00:00Z", { allergies: answer("yes", "Synthetic peanut note") });
  // A form whose account is not a resident is not a patient's.
  await form(midwife, "2026-01-04T02:00:00Z", {});

  // The list: newest first, answers as flags only, never the typed text.
  const all = await search(doctor);
  assert.equal(all.status, 200, h.json(all));
  assert.equal(all.headers["cache-control"], "no-store");
  assert.deepEqual(names(all), ["Synthetic Carla Reyes", "Synthetic Ben Cruz", "Synthetic Ana Reyes"]);
  assert.equal(all.body.total, 3);
  assert.deepEqual(all.body.counts, { all: 3, conditions: 1, medicines: 0, allergies: 1, unsure: 1 });
  const anaRow = all.body.rows[2];
  assert.deepEqual(Object.keys(anaRow).sort(), ["_id", "age", "answers", "patientName", "sex", "submittedAt"]);
  assert.equal(anaRow._id, String(anaForm._id));
  assert.equal(anaRow.sex, "female");
  assert.ok(Number.isInteger(anaRow.age) && anaRow.age > 30);
  assert.deepEqual(anaRow.answers, { medicalHistory: "yes", currentMedications: "no", allergies: "unsure" });
  assert.ok(!JSON.stringify(all.body).includes("note"), "no typed details in the list");
  assert.equal(await SystemLog.countDocuments({ action: "RECORD_VIEWED" }), 0, "listing is not an opened record");

  // Filters narrow the rows; the counts stay those of the search.
  const allergies = await search(doctor, { filter: "allergies" });
  assert.deepEqual(names(allergies), ["Synthetic Carla Reyes"]);
  assert.equal(allergies.body.total, 1);
  assert.equal(allergies.body.counts.all, 3);
  assert.deepEqual(names(await search(doctor, { filter: "conditions" })), ["Synthetic Ana Reyes"]);
  assert.deepEqual(names(await search(doctor, { filter: "unsure" })), ["Synthetic Ana Reyes"]);
  assert.deepEqual(names(await search(doctor, { filter: "medicines" })), []);
  assert.equal((await search(doctor, { filter: "nonsense" })).body.total, 3, "an unknown filter means all");

  // Search matches every word of the name, in any order, and takes text literally.
  const reyes = await search(doctor, { search: "  reyes " });
  assert.deepEqual(names(reyes), ["Synthetic Carla Reyes", "Synthetic Ana Reyes"]);
  assert.equal(reyes.body.counts.all, 2);
  assert.deepEqual(names(await search(doctor, { search: "reyes ana" })), ["Synthetic Ana Reyes"]);
  const literal = await search(doctor, { search: "(" });
  assert.equal(literal.status, 200, h.json(literal));
  assert.equal(literal.body.total, 0);
  assert.equal((await search(doctor, { search: { $ne: "" } })).body.total, 3, "a non-text search is ignored");

  const second = await search(doctor, { page: 2, limit: 2 });
  assert.deepEqual(names(second), ["Synthetic Ana Reyes"]);
  assert.equal(second.body.page, 2);
  assert.equal(second.body.limit, 2);
  assert.equal(second.body.total, 3);

  // Opening one returns the answers in full and is written to the audit log.
  const opened = await view(doctor, String(anaForm._id));
  assert.equal(opened.status, 200, h.json(opened));
  assert.equal(opened.headers["cache-control"], "no-store");
  const { entry } = opened.body;
  assert.equal(entry.patientName, "Synthetic Ana Reyes");
  assert.equal(entry.submittedAt, "2026-01-01T02:00:00.000Z");
  assert.deepEqual(entry.medicalHistory, { answer: "yes", details: "Synthetic hypertension note" });
  assert.deepEqual(entry.currentMedications, { answer: "no", details: "" });
  assert.deepEqual(entry.allergies, { answer: "unsure", details: "" });
  assert.ok(!("email" in entry) && !("resident" in entry), "no account details travel with the answers");

  const logs = await SystemLog.find({ action: "RECORD_VIEWED" }).lean();
  assert.equal(logs.length, 1);
  assert.equal(String(logs[0].userId), String(doctor._id));
  assert.equal(logs[0].resource, "PreConsultation");
  assert.equal(logs[0].resourceId, String(anaForm._id));
  assert.ok(!JSON.stringify(logs).match(/hypertension|Ana Reyes/), "the log holds no answers or name");

  // A date for a later change shows only when the answers were saved again.
  assert.ok(entry.updatedAt, "this form was written after it was first submitted");
  const benForm = await PreConsultation.findOne({ resident: ben._id }).lean();
  await PreConsultation.collection.updateOne({ _id: benForm._id }, { $set: { completedAt: benForm.updatedAt } });
  assert.equal((await view(doctor, String(benForm._id))).body.entry.updatedAt, null);

  assert.equal((await view(doctor, "000000000000000000000000")).status, 404);
  assert.equal((await view(doctor, "not-an-id")).status, 400);
  assert.equal((await view(doctor, undefined)).status, 400);
  const staffForm = await PreConsultation.findOne({ resident: midwife._id }).lean();
  assert.equal((await view(doctor, String(staffForm._id))).status, 404, "a non-resident's form cannot be opened");

  // Only doctors read these.
  for (const other of [midwife, bhw, admin, ana]) {
    assert.equal((await search(other)).status, 403, `${other.role} cannot list`);
    assert.equal((await view(other, String(anaForm._id))).status, 403, `${other.role} cannot open`);
  }
  for (const path of ["search", "view"]) {
    const signedOut = await h.request(`/doctor/pre-consultations/${path}`, { method: "POST", headers: h.MOBILE, body: {} });
    assert.equal(signedOut.status, 401, `signed-out ${path} is refused`);
  }
  assert.equal(await SystemLog.countDocuments({ action: "RECORD_VIEWED" }), 2, "refused reads are not views");

  console.log("Pre-consultation review assertions passed");
};

run().then(() => h.teardown()).catch(async (error) => { console.error(error); await h.teardown(); process.exitCode = 1; });
