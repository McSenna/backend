"use strict";

// Masterlist import: header row detection and automatic column matching.

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeHeader, fieldOfHeader, detectHeaderRow, autoMapColumns } = require("../../services/masterList/import/headers");

test("headers normalize: case, spaces, underscores, dots, slashes, hyphens", () => {
  assert.equal(normalizeHeader(" Date_of-Birth "), "dateofbirth");
  assert.equal(normalizeHeader("M.I."), "mi");
  assert.equal(normalizeHeader("Sitio/Street"), "sitiostreet");
});

test("synonyms, Filipino headers and hints match the right field", () => {
  const cases = {
    Apelyido: "lastName", Pangalan: "firstName", Kapanganakan: "dateOfBirth", Kasarian: "sex",
    "Petsa ng Kapanganakan": "dateOfBirth", SURNAME: "lastName", "given name": "firstName",
    "Date of Birth (MM/DD/YYYY)": "dateOfBirth", "Purok/Sitio": "purok", "Marital Status": "civilStatus",
    "Name Extension": "suffix", "Middle Initial": "middleName", Zone: "purok", Kalye: "street",
  };
  for (const [header, field] of Object.entries(cases)) assert.equal(fieldOfHeader(header)?.field, field, header);
  assert.equal(fieldOfHeader("Status of account"), null);
  assert.equal(fieldOfHeader("contactNo"), null);
});

test("header row is found below a title block", () => {
  const table = [["Barangay 61 Maslog"], ["Resident list 2026"], [], ["Last name", "First name", "DOB", "Sex"], ["Reyes", "Ana", "1/2/1990", "F"]];
  assert.equal(detectHeaderRow(table), 3);
  assert.equal(detectHeaderRow([["Reyes", "Ana", "1/2/1990"]]), -1);
});

test("one clear match per field; unmatched columns are listed", () => {
  const headers = ["Last Name", "First Name", "Middle Name", "Birthdate", "Sex", "Civil Status", "Purok", "Sitio", "contactNo", "remarks"];
  const result = autoMapColumns(headers);
  assert.equal(result.needsColumns, false);
  assert.equal(result.columns.dateOfBirth, 3);
  assert.equal(result.columns.street, 7);
  assert.equal(result.columns.suffix, -1);
  assert.deepEqual(result.ignored, ["contactNo", "remarks"]);
});

test("a missing required column asks for that field only", () => {
  const result = autoMapColumns(["Last Name", "First Name", "Sex", "Civil Status", "Purok", "Born on"]);
  assert.equal(result.needsColumns, true);
  assert.deepEqual(result.missing, ["dateOfBirth"]);
  assert.deepEqual(result.ambiguous, []);
  const answered = autoMapColumns(["Last Name", "First Name", "Sex", "Civil Status", "Purok", "Born on"], { dateOfBirth: 5 });
  assert.equal(answered.needsColumns, false);
  assert.equal(answered.columns.dateOfBirth, 5);
});

test("two columns matching one field ask which one", () => {
  const headers = ["Surname", "Last Name", "First Name", "DOB", "Sex", "Status", "Purok"];
  const result = autoMapColumns(headers);
  assert.deepEqual(result.ambiguous, [{ field: "lastName", options: [0, 1] }]);
  assert.equal(result.needsColumns, true);
  const answered = autoMapColumns(headers, { lastName: 1 });
  assert.equal(answered.needsColumns, false);
  assert.deepEqual(answered.ignored, ["Surname"]);
});

test("an exact synonym wins over a prefix match; optional ambiguity can be answered with none", () => {
  const exactWins = autoMapColumns(["Last name", "First name", "DOB", "Sex", "Status", "Purok", "Purok/Sitio"]);
  assert.equal(exactWins.columns.purok, 5);
  assert.deepEqual(exactWins.ignored, ["Purok/Sitio"]);
  const hinted = autoMapColumns(["Last name", "First name", "Birthdate", "Birthdate (old)", "Sex", "Status", "Purok"]);
  assert.deepEqual(hinted.ambiguous.map((entry) => entry.field), ["dateOfBirth"]);
  const streets = autoMapColumns(["Last name", "First name", "DOB", "Sex", "Status", "Purok", "Address", "Sitio"]);
  assert.deepEqual(streets.ambiguous, [{ field: "street", options: [6, 7] }]);
  const none = autoMapColumns(["Last name", "First name", "DOB", "Sex", "Status", "Purok", "Address", "Sitio"], { street: -1 });
  assert.equal(none.needsColumns, false);
  assert.equal(none.columns.street, -1);
});
