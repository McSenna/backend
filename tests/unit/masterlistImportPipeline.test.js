"use strict";

// Masterlist import: CSV fixtures through the whole pure pipeline.
// Every row lands in exactly one bucket and the counts add up.

const test = require("node:test");
const assert = require("node:assert/strict");
const { runFixture, runTable, byRow } = require("../fixtures/masterlistImport/runPipeline");

const addsUp = (counts) => counts.ready + counts.duplicate + counts.possible + counts.notEligible === counts.total;

test("month-first CSV: dates, puroks and sitios; rows numbered as in the file", async () => {
  const { rows, counts, dateFormat } = await runFixture("month-first.csv");
  assert.deepEqual(rows.map((row) => row.rowNumber), [2, 3, 4]);
  assert.deepEqual([dateFormat.order, dateFormat.source], ["monthFirst", "detected"]);
  assert.deepEqual(dateFormat.sample, { raw: "4/20/02", iso: "2002-04-20" });
  assert.deepEqual(rows.map((row) => row.value.dateOfBirth), ["2002-04-20", "1990-03-05", "1985-12-01"]);
  assert.deepEqual(rows.map((row) => row.value.address), ["Purok 6, West San Jose", "Purok 4, Gumihan", "Purok 1, Centro"]);
  assert.equal(counts.ready, 3);
  assert.ok(addsUp(counts));
});

test("day-first CSV reads the same people on the same days", async () => {
  const { rows, dateFormat } = await runFixture("day-first.csv");
  assert.equal(dateFormat.order, "dayFirst");
  assert.deepEqual(rows.map((row) => row.value.dateOfBirth), ["2002-04-20", "1990-05-03", "1985-12-01"]);
});

test("ambiguous CSV defaults to month first; changing the order re-reads it", async () => {
  const first = await runFixture("ambiguous.csv");
  assert.equal(first.dateFormat.source, "default");
  assert.equal(first.rows[0].value.dateOfBirth, "1990-03-05");
  const changed = await runFixture("ambiguous.csv", { dateOrder: "dayFirst" });
  assert.equal(changed.rows[0].value.dateOfBirth, "1990-05-03");
});

test("mixed CSV flags only the rows that can't prove their order", async () => {
  const { rows, counts, dateFormat } = await runFixture("mixed.csv");
  assert.equal(dateFormat.mixed, true);
  assert.deepEqual(rows.map((row) => row.status), ["ready", "ready", "notEligible", "ready"]);
  assert.deepEqual(rows[2].issues, [{ code: "mixed_date_format", field: "dateOfBirth" }]);
  assert.ok(addsUp(counts));
});

test("Filipino headers with BOM and semicolons; extra columns are listed, not imported", async () => {
  const { sheet, rows } = await runFixture("filipino-headers.csv");
  assert.deepEqual(sheet.mapping.ignored, ["contactNo", "remarks"]);
  assert.deepEqual(rows[0].value, {
    lastName: "Santos", firstName: "Ana", middleName: "", suffix: "", dateOfBirth: "1990-01-15",
    sex: "female", civilStatus: "married", purok: "Purok 3", street: "Polique", address: "Purok 3, Polique",
  });
});

test("names: ñ kept, caps fixed, dela Cruz variants and a suffix in the first name are one person", async () => {
  const { rows, counts } = await runFixture("names.csv");
  const row = byRow(rows);
  assert.equal(row[2].value.lastName, "Peñaflor");
  assert.equal(row[2].value.firstName, "José");
  assert.equal(row[3].status, "ready");
  assert.deepEqual([row[4].status, row[4].match.otherRow], ["duplicate", 3]);
  assert.deepEqual([row[5].status, row[5].match.otherRow], ["duplicate", 3]);
  assert.deepEqual([row[6].value.firstName, row[6].value.suffix], ["Mark", "Jr."]);
  assert.equal(row[7], undefined, "the empty line is skipped and not counted");
  assert.deepEqual([row[8].status, row[8].match.reason, row[8].match.otherRow], ["duplicate", "repeated_in_file", 6]);
  assert.equal(counts.total, 6);
  assert.ok(addsUp(counts));
});

test("every not-eligible code", async () => {
  const { rows, counts } = await runFixture("not-eligible.csv");
  const codes = rows.map((row) => row.issues.map((issue) => issue.code).join(","));
  assert.deepEqual(codes, [
    "missing_last_name", "missing_first_name", "missing_dob", "unreadable_dob", "future_dob", "too_old_dob",
    "invalid_sex", "unknown_purok", "missing_purok", "name_has_digits", "missing_sex", "missing_civil_status", "invalid_civil_status",
  ]);
  assert.deepEqual(rows[3].issues[0], { code: "unreadable_dob", field: "dateOfBirth", rawValue: "2/31/1990" });
  assert.deepEqual(rows[7].issues[0], { code: "unknown_purok", field: "purok", rawValue: "14" });
  assert.equal(counts.notEligible, 13);
  assert.equal(counts.toAdd, 0);
});

test("a missing required column stops before rows are read", () => {
  const { sheet, rows } = runTable([["Last name", "First name", "Sex", "Status", "Purok"], ["Reyes", "Ana", "F", "Single", "1"]]);
  assert.deepEqual(sheet.mapping.missing, ["dateOfBirth"]);
  assert.equal(rows, undefined);
});

test("empty files, files without a header row and row limits", () => {
  assert.equal(runTable([[""], []]).sheet.error.code, "empty_file");
  assert.equal(runTable([["Reyes", "Ana"], ["Cruz", "Ben"]]).sheet.error.code, "no_header_row");
  assert.equal(runTable([["Last name", "First name"]]).sheet.error.code, "empty_file");
  const header = ["Last name", "First name", "DOB", "Sex", "Status", "Purok"];
  const rowsOf = (n) => [header, ...Array.from({ length: n }, (_v, i) => [`Reyes${"abcdefghij"[i % 10]}`, `Ana`, "1990-01-01", "F", "Single", "1"])];
  assert.equal(runTable(rowsOf(7000)).counts.total, 7000);
  assert.deepEqual(runTable(rowsOf(7001)).sheet.error, { code: "too_many_rows", rowCount: 7001 });
});
