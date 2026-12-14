"use strict";
// PATCH /profile saves a doctor's License, PTR and S2 numbers; no other role may.
const assert = require("node:assert/strict");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const { initializeResidentWebAccess } = require("../../services/residentWebAccess");

const PASSWORD = "SyntheticPass123!";
const account = (role, email) =>
  User.create({
    fullname: `Synthetic ${role}`, email, password: PASSWORD, role, status: "active", verified: true, gender: "female",
    dateOfBirth: new Date("1990-01-01"), address: "Purok 4, Gumihan, Barangay Maslog, Legazpi City, Albay",
  });

const run = async () => {
  await h.setup();
  await initializeResidentWebAccess();
  const doctor = await account("doctor", "doctor.numbers@maslogcare.test");
  const midwife = await account("midwife", "midwife.numbers@maslogcare.test");
  const signIn = async (user) =>
    (await h.request("/login", { method: "POST", body: { email: user.email, password: PASSWORD, clientPlatform: "web" } })).body.token;
  const patchAs = (token) => (body) => h.request("/profile", { method: "PATCH", headers: { Authorization: `Bearer ${token}` }, body });

  const doctorToken = await signIn(doctor);
  assert.ok(doctorToken, "doctor signed in");
  const patch = patchAs(doctorToken);

  const before = await h.request("/profile", { headers: { Authorization: `Bearer ${doctorToken}` } });
  assert.deepEqual(before.body.user.doctorNumbers, { licenseNo: "", ptrNo: "", s2No: "" }, "a new doctor reads blanks");

  const saved = await patch({ licenseNo: " TEST-0012345 ", ptrNo: "TEST-PTR/2026", s2No: "TEST-S2-001" });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(saved.body.user.doctorNumbers, { licenseNo: "TEST-0012345", ptrNo: "TEST-PTR/2026", s2No: "TEST-S2-001" });
  assert.equal((await User.findById(doctor._id).lean()).licenseNo, "TEST-0012345");

  const cleared = await patch({ s2No: "" });
  assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
  assert.equal(cleared.body.user.doctorNumbers.s2No, "");
  assert.equal(cleared.body.user.doctorNumbers.ptrNo, "TEST-PTR/2026", "numbers not sent stay");

  const symbol = await patch({ ptrNo: "12#34" });
  assert.equal(symbol.status, 400, JSON.stringify(symbol.body));
  assert.ok(symbol.body.fieldErrors?.ptrNo, "the refusal names the PTR field");
  assert.equal((await User.findById(doctor._id).lean()).ptrNo, "TEST-PTR/2026", "nothing in that save is written");

  const midwifeToken = await signIn(midwife);
  const refused = await patchAs(midwifeToken)({ licenseNo: "TEST-MW-1" });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.equal((await User.findById(midwife._id).lean()).licenseNo, "");
  const midwifeView = await h.request("/profile", { headers: { Authorization: `Bearer ${midwifeToken}` } });
  assert.equal(midwifeView.body.user.doctorNumbers, null);

  console.log("Profile doctor number assertions passed");
};

run().then(() => h.teardown()).catch(async (error) => { console.error(error); await h.teardown(); process.exitCode = 1; });
