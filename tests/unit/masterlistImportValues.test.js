"use strict";

// Masterlist import: names, suffixes, sex, civil status and purok values.
// Every name here is invented.

const test = require("node:test");
const assert = require("node:assert/strict");
const { cleanText } = require("../../services/masterList/import/text");
const { cleanName, normalizeSuffix, normalizeNames } = require("../../services/masterList/import/names");
const { readSex, readCivilStatus, readPurok, streetFor, addressOf } = require("../../services/masterList/import/values");

test("text loses invisible characters and extra spaces", () => {
  assert.equal(cleanText(" Ana​  Marie﻿ "), "Ana Marie");
  assert.equal(cleanText(null), "");
});

test("only ALL CAPS or all lowercase names are re-cased; ñ and accents stay", () => {
  assert.equal(cleanName("DELA CRUZ"), "Dela Cruz");
  assert.equal(cleanName("DE LA CRUZ"), "De la Cruz");
  assert.equal(cleanName("dela Cruz"), "dela Cruz");
  assert.equal(cleanName("De La Cruz"), "De La Cruz");
  assert.equal(cleanName("PEÑAFLOR"), "Peñaflor");
  assert.equal(cleanName("josé"), "José");
  assert.equal(cleanName("MA. LUISA"), "Ma. Luisa");
  assert.equal(cleanName("Ma. Luisa"), "Ma. Luisa");
  assert.equal(cleanName("O'NEIL-SANTOS"), "O'Neil-Santos");
});

test("suffixes normalize and move out of the first or last name", () => {
  assert.deepEqual(["jr", "JR.", "Sr", "ii", "iii", "IV", "junior"].map(normalizeSuffix), ["Jr.", "Jr.", "Sr.", "II", "III", "IV", "Jr."]);
  assert.deepEqual(normalizeNames({ lastName: "Tan", firstName: "Mark Jr", middleName: "", suffix: "" }),
    { lastName: "Tan", firstName: "Mark", middleName: "", suffix: "Jr." });
  assert.deepEqual(normalizeNames({ lastName: "BAUTISTA III", firstName: "LEO", middleName: "", suffix: "" }),
    { lastName: "Bautista", firstName: "Leo", middleName: "", suffix: "III" });
  assert.equal(normalizeNames({ lastName: "Tan", firstName: "Mark Jr", middleName: "", suffix: "Sr" }).firstName, "Mark Jr");
  assert.equal(normalizeNames({ lastName: "Tan", firstName: "Juan V", middleName: "", suffix: "" }).firstName, "Juan V");
});

test("sex reads English letters and words and Filipino words", () => {
  assert.deepEqual(["M", "male", "Lalaki", "F", "FEMALE", "babae"].map(readSex), ["male", "male", "male", "female", "female", "female"]);
  assert.equal(readSex("X"), "");
});

test("civil status maps spellings and Filipino terms to the app's values", () => {
  const cases = { Single: "single", Kasal: "married", "Live-in": "single_live_in", Widower: "widowed", Balo: "widowed", "Solo Parent": "single_solo_parent", "Legally separated": "separated" };
  for (const [text, value] of Object.entries(cases)) assert.equal(readCivilStatus(text), value, text);
  assert.equal(readCivilStatus("Complicated"), "");
});

test("purok spellings read as 'Purok N' and must be on the barangay's list", () => {
  for (const text of ["6", "P6", "Prk 6", "Prk. 6", "Purok-6", "purok 6", "PUROK 6"]) {
    assert.deepEqual(readPurok(text), { purok: "Purok 6", rest: "", known: true, empty: false }, text);
  }
  assert.equal(readPurok("Purok 6, West San Jose").rest, "West San Jose");
  assert.equal(readPurok("Purok 14").known, false);
  assert.equal(readPurok("Centro").known, false);
  assert.equal(readPurok("").empty, true);
});

test("street: the file's value, else text after the purok, else the purok's only sitio", () => {
  assert.equal(streetFor({ purok: "Purok 4", rest: "", street: "Rizal St." }), "Rizal St.");
  assert.equal(streetFor({ purok: "Purok 6", rest: "West San Jose", street: "" }), "West San Jose");
  assert.equal(streetFor({ purok: "Purok 4", rest: "", street: "" }), "Gumihan");
  assert.equal(streetFor({ purok: "Purok 2", rest: "", street: "" }), "");
  assert.equal(addressOf({ purok: "Purok 4", street: "Gumihan" }), "Purok 4, Gumihan");
  assert.equal(addressOf({ purok: "Purok 2", street: "" }), "Purok 2");
});
