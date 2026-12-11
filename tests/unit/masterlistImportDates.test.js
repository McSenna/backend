"use strict";

// Masterlist import: birth dates are never silently swapped.

const test = require("node:test");
const assert = require("node:assert/strict");
const { readDateCell, detectDateOrder, resolveReading, birthDateIssue } = require("../../services/masterList/import/dates");

const TODAY = "2026-12-11";
const read = (text) => readDateCell(text, { today: TODAY });
const column = (texts, chosen) => {
  const readings = texts.map(read);
  const format = detectDateOrder(readings, chosen);
  return { format, dates: readings.map((reading) => resolveReading(reading, format)) };
};

test("month-first file: 4/20/02 proves the order and is Apr 20, 2002", () => {
  const { format, dates } = column(["4/20/02", "3/5/1990", "12/1/1985"]);
  assert.deepEqual([format.order, format.source, format.mixed], ["monthFirst", "detected", false]);
  assert.deepEqual(dates, ["2002-04-20", "1990-03-05", "1985-12-01"]);
});

test("day-first file: 20/04/2002 proves day first for the whole column", () => {
  const { format, dates } = column(["20/04/2002", "03/05/1990", "1/12/1985"]);
  assert.deepEqual([format.order, format.source], ["dayFirst", "detected"]);
  assert.deepEqual(dates, ["2002-04-20", "1990-05-03", "1985-12-01"]);
});

test("ambiguous-only file uses the default, and Change re-reads it", () => {
  const detected = column(["03/05/1990", "11/12/2001"]);
  assert.deepEqual([detected.format.order, detected.format.source], ["monthFirst", "default"]);
  assert.deepEqual(detected.dates, ["1990-03-05", "2001-11-12"]);
  const changed = column(["03/05/1990", "11/12/2001"], "dayFirst");
  assert.deepEqual([changed.format.order, changed.format.source], ["dayFirst", "chosen"]);
  assert.deepEqual(changed.dates, ["1990-05-03", "2001-12-11"]);
});

test("mixed file: rows that prove their own order are read, ambiguous rows are flagged", () => {
  const { format, dates } = column(["4/20/02", "20/04/2002", "03/05/1990", "7/7/1977"]);
  assert.equal(format.mixed, true);
  assert.deepEqual(dates, ["2002-04-20", "2002-04-20", "mixed", "1977-07-07"]);
  assert.equal(birthDateIssue(dates[2], { today: TODAY }), "mixed_date_format");
});

test("Excel serials, real date cells, ISO and month names read directly", () => {
  assert.deepEqual(read("37366"), { kind: "date", iso: "2002-04-20" });
  assert.deepEqual(read({ date: "1990-01-15", text: "1/15/90" }), { kind: "date", iso: "1990-01-15" });
  assert.deepEqual(read("2002-04-20"), { kind: "date", iso: "2002-04-20" });
  assert.deepEqual(read("2002-04-20 00:00:00"), { kind: "date", iso: "2002-04-20" });
  assert.deepEqual(read("Apr 20, 2002"), { kind: "date", iso: "2002-04-20" });
  assert.deepEqual(read("20-Apr-02"), { kind: "date", iso: "2002-04-20" });
  assert.deepEqual(read("20 April 2002"), { kind: "date", iso: "2002-04-20" });
  assert.equal(read("1990").kind, "unreadable");
  assert.equal(read("sometime in 1990").kind, "unreadable");
  assert.equal(read("  ").kind, "empty");
});

test("two-digit years pivot on the current year", () => {
  const year = (text) => resolveReading(read(text), { order: "monthFirst", mixed: false }).slice(0, 4);
  assert.equal(year("1/1/00"), "2000");
  assert.equal(year("1/1/26"), "2026");
  assert.equal(year("1/1/27"), "1927");
  assert.equal(year("1/1/99"), "1999");
});

test("impossible, future and pre-1900 dates are issues", () => {
  const format = { order: "monthFirst", mixed: false };
  assert.equal(birthDateIssue(resolveReading(read("2/31/1990"), format), { today: TODAY }), "unreadable_dob");
  assert.equal(birthDateIssue(read("2001-02-29").iso, { today: TODAY }), "unreadable_dob");
  assert.equal(birthDateIssue("2027-01-01", { today: TODAY }), "future_dob");
  assert.equal(birthDateIssue("1899-12-31", { today: TODAY }), "too_old_dob");
  assert.equal(birthDateIssue("2026-12-11", { today: TODAY }), null);
});
