"use strict";

// A doctor types their License, PTR and S2 numbers in their own profile (PATCH /profile).
const { DOCTOR_ONLY_MESSAGE, EDITABLE_FIELDS, buildProfileUpdate } = require("../../services/profile/profileUpdateBuilder");
const { buildUserResponse } = require("../../services/auth/authResponse");
const { toMasterlistDetail } = require("../../services/medicalRecord/masterlistPresenter");

let passed = 0;
let failed = 0;

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL  ${name}${detail ? `: ${detail}` : ""}`);
  }
}

const refusal = (run) => {
  try {
    run();
    return null;
  } catch (error) {
    return error;
  }
};

const doctor = { role: "doctor", gender: "male", fullname: "Test Doctor" };

for (const field of ["licenseNo", "ptrNo", "s2No"]) {
  check(`${field} is an editable profile field`, EDITABLE_FIELDS.includes(field));
}

const saved = buildProfileUpdate({ licenseNo: " 0123456 ", ptrNo: "LP-2026/0001", s2No: "S2  1234.5" }, doctor);
check("a license number is trimmed", saved.licenseNo === "0123456", saved.licenseNo);
check("dashes and slashes are kept", saved.ptrNo === "LP-2026/0001", saved.ptrNo);
check("inner spaces collapse to one", saved.s2No === "S2 1234.5", saved.s2No);

const cleared = buildProfileUpdate({ s2No: "   " }, doctor);
check("a blank number clears it", cleared.s2No === "");
check("numbers not sent are left alone", !("licenseNo" in cleared) && !("ptrNo" in cleared));

const tooLong = refusal(() => buildProfileUpdate({ licenseNo: "1".repeat(31) }, doctor));
check("31 characters are refused", Boolean(tooLong?.details?.fieldErrors?.licenseNo), tooLong?.message);
check("30 characters are accepted", buildProfileUpdate({ licenseNo: "1".repeat(30) }, doctor).licenseNo.length === 30);

const symbol = refusal(() => buildProfileUpdate({ ptrNo: "12#34" }, doctor));
check("other symbols are refused on that field", Boolean(symbol?.details?.fieldErrors?.ptrNo), symbol?.message);

for (const role of ["midwife", "bhw", "admin", "resident"]) {
  const refused = refusal(() => buildProfileUpdate({ licenseNo: "0123456" }, { role, gender: "female" }));
  check(`a ${role} cannot save a license number`, refused?.message === DOCTOR_ONLY_MESSAGE, refused?.message);
}

const doctorView = buildUserResponse({ role: "doctor", licenseNo: "0123456" });
check("a doctor's account carries their numbers", doctorView.doctorNumbers?.licenseNo === "0123456" && doctorView.doctorNumbers?.s2No === "");
check("other accounts carry none", buildUserResponse({ role: "midwife", licenseNo: "x" }).doctorNumbers === null);

// The record detail hands the signing doctor's numbers to the printed summary.
const detailOf = (provider, providerRole) =>
  toMasterlistDetail({ _id: "r1", serviceType: "general_checkup", provider, providerRole, resident: null }, { identities: new Map(), linkage: new Map() }, { role: "doctor" });
const signed = detailOf({ _id: "u1", fullname: "Test Doctor", role: "doctor", licenseNo: "TEST-1", ptrNo: "", s2No: "TEST-3" }, "doctor");
check("a doctor's record detail carries their numbers", signed.providerNumbers?.licenseNo === "TEST-1" && signed.providerNumbers?.s2No === "TEST-3", JSON.stringify(signed.providerNumbers));
check("a midwife's record detail carries none", detailOf({ _id: "u2", fullname: "Test Midwife", role: "midwife", licenseNo: "x" }, "midwife").providerNumbers === null);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
