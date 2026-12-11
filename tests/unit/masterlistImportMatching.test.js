"use strict";

// Masterlist import: exact and possible matches against existing residents,
// the matching keys behind them, and the admin's Skip / Add anyway answers.

const test = require("node:test");
const assert = require("node:assert/strict");
const { keysOf, editDistanceAtMostOne, jaroWinkler, nearBirthDate } = require("../../services/masterList/import/matchKeys");
const { runTable, byRow } = require("../fixtures/masterlistImport/runPipeline");

const HEADER = ["Last name", "First name", "Middle name", "DOB", "Sex", "Status", "Purok"];
const person = (last, first, middle, dob, purok = "6") => [last, first, middle, dob, "F", "Single", purok];
const resident = (id, lastName, firstName, middleName, dateOfBirth, purok = "Purok 6") =>
  ({ masterResidentId: id, lastName, firstName, middleName, suffix: "", dateOfBirth, purok, isActive: true });

const EXISTING = [
  resident("MSL-0000000A", "Dela Cruz", "Ana", "Reyes", "1992-02-02"),
  resident("MSL-0000000B", "Peñaflor", "Rosa", "", "1980-06-01"),
  resident("MSL-0000000C", "Bautista", "Carmela", "", "1975-04-05"),
  resident("MSL-0000000D", "Lim", "Joy", "", "2001-08-08", "Purok 2"),
];

test("matching keys fold accents, particles and spaces", () => {
  const a = keysOf({ lastName: "De La Cruz", firstName: "Ana", middleName: "Reyes", dateOfBirth: "1992-02-02" });
  const b = keysOf({ lastName: "delacruz", firstName: "ANA", middleName: "R.", dateOfBirth: "1992-02-02" });
  assert.deepEqual([a.last, a.first, a.middleInitial], [b.last, b.first, b.middleInitial]);
  assert.equal(keysOf({ lastName: "Peña" }).last, "pena");
  assert.equal(keysOf({ suffix: "Junior" }).suffix, keysOf({ suffix: "jr." }).suffix);
});

test("near-match helpers", () => {
  assert.ok(editDistanceAtMostOne("carmela", "carmella"));
  assert.ok(editDistanceAtMostOne("rosa", "rose"));
  assert.ok(!editDistanceAtMostOne("rosa", "rosalinda"));
  assert.ok(jaroWinkler("jonathan", "jonathon") >= 0.92);
  assert.ok(nearBirthDate("1990-03-31", "1990-04-01"));
  assert.ok(nearBirthDate("1975-04-05", "1975-05-04"));
  assert.ok(!nearBirthDate("1990-01-01", "1990-01-03"));
});

test("exact and possible matches, each with its reason", () => {
  const { rows, counts } = runTable([
    HEADER,
    person("DE LA CRUZ", "ANA", "R", "1992-02-02"),
    person("Peñaflor", "Rosa", "", "1980-06-01", "3"),
    person("Bautista", "Carmela", "", "1975-05-04"),
    person("Bautista", "Carmella", "", "1975-04-05"),
    person("Lim", "Joy", "", "2001-08-09", "2"),
    person("Dela Cruz", "Ana", "Q", "1992-02-02"),
    person("Santos", "Ana", "", "1992-02-02"),
  ], { existing: EXISTING });
  const row = byRow(rows);
  assert.deepEqual([row[2].status, row[2].match.reason, row[2].match.masterlistId], ["duplicate", "same_name_and_birth_date", "MSL-0000000A"]);
  assert.deepEqual([row[3].status, row[3].match.reason], ["possible", "other_purok"]);
  assert.deepEqual([row[4].status, row[4].match.reason], ["possible", "birth_date_near"]);
  assert.deepEqual([row[5].status, row[5].match.reason], ["possible", "first_name_similar"]);
  assert.deepEqual([row[6].status, row[6].match.reason], ["possible", "birth_date_near"]);
  assert.equal(row[7].status, "ready", "a different middle initial is a different person");
  assert.equal(row[8].status, "ready");
  assert.equal(row[3].decision, "skip");
  assert.equal(row[2].match.existing.purok, "Purok 6");
  assert.deepEqual([counts.duplicate, counts.possible, counts.ready, counts.toAdd, counts.skipped], [1, 4, 2, 2, 5]);
});

test("Add anyway counts a possible match in; other statuses ignore decisions", () => {
  const table = [HEADER, person("Peñaflor", "Rosa", "", "1980-06-01", "3"), person("Dela Cruz", "Ana", "", "1992-02-02")];
  const { rows, counts } = runTable(table, { existing: EXISTING, decisions: { 2: "add", 3: "add" } });
  assert.deepEqual(rows.map((row) => row.decision), ["add", undefined]);
  assert.deepEqual([counts.toAdd, counts.skipped], [1, 1]);
});

test("a repeated row is a file duplicate before it is checked against the masterlist", () => {
  const table = [HEADER, person("Uy", "Lea", "", "1999-09-09"), person("Uy", "Lea", "", "1999-09-09")];
  const { rows } = runTable(table, { existing: [resident("MSL-0000000E", "Uy", "Lea", "", "1999-09-09")] });
  assert.deepEqual(rows.map((row) => row.match.kind), ["exact", "inFile"]);
});

test("7,000 rows against 3,000 residents preview well under the time budget", () => {
  const names = Array.from({ length: 7000 }, (_v, i) => person(`Family${i % 900}`, `Given${i}`, "", `19${String(50 + (i % 49)).padStart(2, "0")}-0${1 + (i % 9)}-1${i % 10}`));
  const existing = Array.from({ length: 3000 }, (_v, i) => resident(`MSL-${String(i).padStart(8, "0")}`, `Family${i % 900}`, `Given${i * 2}`, "", "1970-01-01"));
  const started = Date.now();
  const { counts } = runTable([HEADER, ...names], { existing });
  const elapsed = Date.now() - started;
  assert.equal(counts.total, 7000);
  assert.ok(elapsed < 3000, `took ${elapsed} ms`);
});
