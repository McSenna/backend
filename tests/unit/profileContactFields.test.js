"use strict";

// The resident phone app's Personal details saves civil status, purok and street through PATCH /profile.
const { EDITABLE_FIELDS, buildProfileUpdate } = require("../../services/profile/profileUpdateBuilder");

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

const current = {
  gender: "female",
  fullname: "Test Sample",
  firstName: "Test",
  surname: "Sample",
  suffix: "",
  civilStatus: "single",
  addressDetails: {
    houseNumberOrPurok: "Purok 4",
    street: "Gumihan",
    barangay: "Maslog",
    cityMunicipality: "Legazpi City",
    province: "Albay",
  },
};

for (const field of ["civilStatus", "purok", "street"]) {
  check(`${field} is an editable profile field`, EDITABLE_FIELDS.includes(field));
}
check("email is still not editable from the profile", !EDITABLE_FIELDS.includes("email"));

const married = buildProfileUpdate({ civilStatus: " Married " }, current);
check("civil status is stored as its lowercase code", married.civilStatus === "married", married.civilStatus);
check("a civil status change leaves the address alone", !("address" in married) && !("addressDetails" in married));

const liveIn = buildProfileUpdate({ civilStatus: "single_live_in" }, current);
check("every stored option is accepted", liveIn.civilStatus === "single_live_in");

const unknownStatus = refusal(() => buildProfileUpdate({ civilStatus: "engaged" }, current));
check("an unknown civil status is refused", unknownStatus?.statusCode === 400, unknownStatus?.message);
check("the refusal names the civilStatus field", Boolean(unknownStatus?.details?.fieldErrors?.civilStatus));

const moved = buildProfileUpdate({ purok: " Purok 2 ", street: "Pangulo" }, current);
check("purok and street are trimmed into the address parts",
  moved.addressDetails?.houseNumberOrPurok === "Purok 2" && moved.addressDetails?.street === "Pangulo");
check("the one-line address is rebuilt from the parts",
  moved.address === "Purok 2, Pangulo, Barangay Maslog, Legazpi City, Albay", moved.address);
check("barangay, city and province are kept", moved.addressDetails?.cityMunicipality === "Legazpi City" && moved.addressDetails?.province === "Albay");

const streetOnly = buildProfileUpdate({ street: "Centro" }, current);
check("a street on its own keeps the stored purok",
  streetOnly.addressDetails?.houseNumberOrPurok === "Purok 4" && streetOnly.addressDetails?.street === "Centro");

const blankPurok = refusal(() => buildProfileUpdate({ purok: "   " }, current));
check("a blank purok is refused", blankPurok?.message === "Purok is required.", blankPurok?.message);
check("the refusal names the purok field", Boolean(blankPurok?.details?.fieldErrors?.purok));

const blankStreet = refusal(() => buildProfileUpdate({ street: "" }, current));
check("a blank street is refused", Boolean(blankStreet?.details?.fieldErrors?.street), blankStreet?.message);

const longStreet = refusal(() => buildProfileUpdate({ street: "x".repeat(101) }, current));
check("a street over 100 characters is refused", Boolean(longStreet?.details?.fieldErrors?.street));

const noParts = refusal(() => buildProfileUpdate({ purok: "Purok 1" }, { ...current, addressDetails: null }));
check("an account with no stored street must send one", Boolean(noParts?.details?.fieldErrors?.street), noParts?.message);

const badPhone = refusal(() => buildProfileUpdate({ phone: "12345" }, current));
check("a phone refusal names the phone field", Boolean(badPhone?.details?.fieldErrors?.phone));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
