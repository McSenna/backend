"use strict";
// PATCH /profile saves civil status, purok and street for the resident phone app's Personal details.
const assert = require("node:assert/strict");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const { initializeResidentWebAccess } = require("../../services/residentWebAccess");

const run = async () => {
  await h.setup();
  await initializeResidentWebAccess();
  const doctor = await User.create({
    fullname: "Synthetic Contact", email: "contact.fields@maslogcare.test", password: "SyntheticPass123!", role: "doctor", status: "active",
    verified: true, phone: "09170000000", gender: "female", dateOfBirth: new Date("1990-01-01"), civilStatus: "single",
    address: "Purok 4, Gumihan, Barangay Maslog, Legazpi City, Albay",
    addressDetails: { houseNumberOrPurok: "Purok 4", street: "Gumihan", barangay: "Maslog", cityMunicipality: "Legazpi City", province: "Albay" },
  });
  const token = (await h.request("/login", { method: "POST", body: { email: doctor.email, password: "SyntheticPass123!", clientPlatform: "web" } })).body.token;
  assert.ok(token, "signed in");
  const patch = (body) => h.request("/profile", { method: "PATCH", headers: { Authorization: `Bearer ${token}` }, body });
  const stored = async () => User.findById(doctor._id).lean();

  const civil = await patch({ civilStatus: "married" });
  assert.equal(civil.status, 200, JSON.stringify(civil.body));
  assert.equal(civil.body.user.civilStatus, "married", "the response carries the new value");
  assert.equal((await stored()).civilStatus, "married");

  const moved = await patch({ phone: "09181234567", purok: "Purok 2", street: "Pangulo" });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  const after = await stored();
  assert.equal(after.phone, "09181234567");
  assert.equal(after.addressDetails.houseNumberOrPurok, "Purok 2");
  assert.equal(after.addressDetails.street, "Pangulo");
  assert.equal(after.address, "Purok 2, Pangulo, Barangay Maslog, Legazpi City, Albay", "the one-line address follows the parts");
  assert.equal(moved.body.user.addressDetails.street, "Pangulo");

  const blank = await patch({ purok: "  ", street: "Centro" });
  assert.equal(blank.status, 400, JSON.stringify(blank.body));
  assert.ok(blank.body.fieldErrors?.purok, "the refusal names the purok field");
  assert.equal((await stored()).addressDetails.street, "Pangulo", "nothing in that save is written");

  const unknown = await patch({ civilStatus: "engaged" });
  assert.equal(unknown.status, 400, JSON.stringify(unknown.body));
  assert.ok(unknown.body.fieldErrors?.civilStatus);

  const email = await patch({ email: "someone.else@maslogcare.test" });
  assert.equal(email.status, 400, "email is not a profile field");
  assert.equal((await stored()).email, doctor.email);

  console.log("Profile contact field assertions passed");
};

run().then(() => h.teardown()).catch(async (error) => { console.error(error); await h.teardown(); process.exitCode = 1; });
