"use strict";

// ID text parsing and identity matching, on made-up OCR output. No real person's data.

const assert = require("assert");
const { parseIdText } = require("../../services/idCheck/idTextParser");
const { matchIdentity } = require("../../services/idCheck/identityMatcher");
const { findDates } = require("../../services/idCheck/dateParse");
const { detectIdType } = require("../../services/idCheck/idTypes");

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${name}: ${error.message}`);
  }
};

const lines = (rows, confidence = 90) => rows.map((text) => ({ text, confidence }));
const extractionOf = (rows, confidence = 90, idType = "") => {
  const { fields, text } = parseIdText(lines(rows, confidence), idType);
  return { fields, text, confidence: confidence / 100, wordCount: text.split(/\s+/).length };
};

const PHILSYS = [
  "REPUBLIKA NG PILIPINAS",
  "Republic of the Philippines",
  "PAMBANSANG PAGKAKAKILANLAN",
  "Philippine Identification Card",
  "1234-5678-9012-3456",
  "Apelyido/Last Name",
  "EXAMPLE",
  "Mga Pangalan/Given Names",
  "TESTA MARIE",
  "Gitnang Apelyido/Middle Name",
  "SAMPLE",
  "Petsa ng Kapanganakan/Date of Birth",
  "MARCH 14, 1992",
  "Tirahan/Address",
  "PUROK 3, BARANGAY 61 MASLOG, LEGAZPI CITY",
];

const DRIVERS = [
  "REPUBLIC OF THE PHILIPPINES",
  "LAND TRANSPORTATION OFFICE",
  "DRIVER'S LICENSE",
  "Last Name, First Name, Middle Name",
  "EXAMPLE, TESTO JR SAMPLE",
  "Nationality Sex Date of Birth",
  "PHL M 1990/07/02",
  "License No. Expiration Date",
  "N01-23-456789 2030/07/02",
];

const typed = {
  firstName: "Testa",
  middleName: "Sample",
  lastName: "Example",
  suffix: "",
  birthDate: "1992-03-14",
};

console.log("\nDates");
check("reads word, slash and day-first dates", () => {
  assert.deepStrictEqual(findDates("MARCH 14, 1992"), ["1992-03-14"]);
  assert.deepStrictEqual(findDates("1990/07/02"), ["1990-07-02"]);
  assert.deepStrictEqual(findDates("02 JUL 1990"), ["1990-07-02"]);
  assert.deepStrictEqual(findDates("07/02/1990"), ["1990-07-02"]);
});
check("repairs O and l inside the digits of a date", () => {
  assert.deepStrictEqual(findDates("l99O/07/02"), ["1990-07-02"]);
});
check("refuses impossible dates", () => {
  assert.deepStrictEqual(findDates("1992-02-30 2001/13/01"), []);
});

console.log("\nID type");
check("tells PhilSys, LTO and UMID apart", () => {
  assert.strictEqual(detectIdType(PHILSYS.join("\n")), "philsys");
  assert.strictEqual(detectIdType(DRIVERS.join("\n")), "drivers_license");
  assert.strictEqual(detectIdType("UNIFIED MULTI-PURPOSE ID\nCRN-0111-2222222-3"), "umid");
  assert.strictEqual(detectIdType("A plain card with no markers"), "");
});

console.log("\nParsing");
check("PhilSys: names, birth date, address and PCN", () => {
  const { fields } = parseIdText(lines(PHILSYS));
  assert.strictEqual(fields.lastName.value, "EXAMPLE");
  assert.strictEqual(fields.firstName.value, "TESTA MARIE");
  assert.strictEqual(fields.middleName.value, "SAMPLE");
  assert.strictEqual(fields.birthDate.value, "1992-03-14");
  assert.strictEqual(fields.idNumber.value, "1234567890123456");
  assert.strictEqual(fields.idType.value, "philsys");
  assert.ok(fields.address.value.includes("MASLOG"));
  assert.strictEqual(fields.lastName.confidence, 0.9);
});
check("driver's license: one name line, suffix split off, sex and number", () => {
  const { fields } = parseIdText(lines(DRIVERS));
  assert.strictEqual(fields.lastName.value, "EXAMPLE");
  assert.strictEqual(fields.firstName.value, "TESTO");
  assert.strictEqual(fields.suffix.value, "Jr.");
  assert.strictEqual(fields.middleName.value, "SAMPLE");
  assert.strictEqual(fields.birthDate.value, "1990-07-02");
  assert.strictEqual(fields.sex.value, "male");
  assert.strictEqual(fields.idNumber.value, "N0123456789");
});
check("a number OCR misread with O for 0 is repaired", () => {
  const rows = PHILSYS.map((row) => (row === "1234-5678-9012-3456" ? "1234-5678-9O12-3456" : row));
  assert.strictEqual(parseIdText(lines(rows)).fields.idNumber.value, "1234567890123456");
});
check("a missing label leaves the field out instead of guessing", () => {
  const { fields } = parseIdText(lines(PHILSYS.filter((row) => !row.includes("Middle Name") && row !== "SAMPLE")));
  assert.strictEqual(fields.middleName, undefined);
});

console.log("\nMatching");
check("everything the same is verified, whatever the case and spacing", () => {
  const result = matchIdentity({ ...typed, firstName: " testa  " }, extractionOf(PHILSYS));
  assert.strictEqual(result.status, "verified", JSON.stringify(result.fields));
});
check("a typed first name that is the first of two given names still matches", () => {
  const firstName = matchIdentity(typed, extractionOf(PHILSYS)).fields.find((f) => f.field === "firstName");
  assert.strictEqual(firstName.result, "match");
});
check("a different birth date fails", () => {
  const result = matchIdentity({ ...typed, birthDate: "1992-03-15" }, extractionOf(PHILSYS));
  assert.strictEqual(result.status, "failed");
  assert.strictEqual(result.fields.find((f) => f.field === "birthDate").idValue, "1992-03-14");
});
check("the ID number and type are reported as found on the ID, not compared with typing", () => {
  const fields = matchIdentity(typed, extractionOf(PHILSYS)).fields;
  assert.strictEqual(fields.find((f) => f.field === "idNumber").result, "match");
  assert.strictEqual(fields.find((f) => f.field === "idType").result, "match");
});
check("an ID number that is not found keeps the check from verified", () => {
  const rows = PHILSYS.filter((row) => row !== "1234-5678-9012-3456");
  const result = matchIdentity(typed, extractionOf(rows));
  assert.strictEqual(result.fields.find((f) => f.field === "idNumber").result, "missing");
  assert.strictEqual(result.status, "partial");
});
check("a different last name fails", () => {
  assert.strictEqual(matchIdentity({ ...typed, lastName: "Sampleton" }, extractionOf(PHILSYS)).status, "failed");
});
check("one letter off in a long name is uncertain, so partial, never verified", () => {
  const result = matchIdentity({ ...typed, lastName: "Exampel" }, extractionOf(PHILSYS));
  assert.strictEqual(result.fields.find((f) => f.field === "lastName").result, "uncertain");
  assert.strictEqual(result.status, "partial");
});
check("a mismatch read with low confidence is uncertain, not failed", () => {
  const result = matchIdentity({ ...typed, birthDate: "1992-03-15" }, extractionOf(PHILSYS, 48));
  assert.strictEqual(result.status, "partial");
});
check("a middle name printed as an initial matches", () => {
  const rows = PHILSYS.map((row) => (row === "SAMPLE" ? "S." : row));
  const middle = matchIdentity(typed, extractionOf(rows)).fields.find((f) => f.field === "middleName");
  assert.strictEqual(middle.result, "match");
});
check("no middle name typed or printed is skipped", () => {
  const rows = PHILSYS.filter((row) => !row.includes("Middle Name") && row !== "SAMPLE");
  const result = matchIdentity({ ...typed, middleName: "" }, extractionOf(rows));
  assert.strictEqual(result.fields.find((f) => f.field === "middleName").result, "skipped");
  assert.strictEqual(result.status, "verified");
});
check("the details are found from the ID's own read, whatever the app sends", () => {
  const { idDetailsFromRead } = require("../../services/idCheck/idDetails");
  const read = { status: "read", extraction: extractionOf(PHILSYS) };
  assert.deepStrictEqual(idDetailsFromRead(read), { idType: "philsys", idNumber: "1234567890123456" });
  assert.deepStrictEqual(idDetailsFromRead({ status: "unreadable", extraction: null }), { idType: "", idNumber: "" });
});
check("a page with almost no text is unreadable", () => {
  assert.strictEqual(matchIdentity(typed, extractionOf(["blur"], 30)).status, "unreadable");
});
check("labels unreadable but the details appear in the text: matched from the text", () => {
  const rows = ["PHILIPPINE IDENTIFICATION CARD", "1234 5678 9012 3456", "EXAMPLE", "TESTA MARIE", "SAMPLE", "MARCH 14, 1992"];
  const result = matchIdentity(typed, extractionOf(rows));
  assert.strictEqual(result.status, "verified", JSON.stringify(result.fields));
});

if (failed > 0) {
  console.log(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nAll ID matching checks passed");
