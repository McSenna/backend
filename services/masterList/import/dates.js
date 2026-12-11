"use strict";

// Birth dates. Real spreadsheet dates, Excel serials, ISO and month-name dates
// read as they are. Numeric "a/b/y" text is ambiguous one row at a time, so the
// order (month first or day first) is decided for the whole column: any value
// whose first part is over 12 proves day first, any whose second part is over
// 12 proves month first. A file that proves both is mixed, and only the rows
// that cannot prove their own order are refused.

const { IMPORT_CONFIG } = require("./config");
const { cellText } = require("./text");

const DAY_MS = 24 * 60 * 60 * 1000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const pad = (value) => String(value).padStart(2, "0");

/** "yyyy-mm-dd" when the parts name a real calendar day, else "". */
const isoOf = (year, month, day) => {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1000 || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return `${year}-${pad(month)}-${pad(day)}`;
};

const pivotOf = (today, configured = IMPORT_CONFIG.twoDigitYearPivot) =>
  configured ?? Number(String(today).slice(2, 4));

const fullYear = (text, pivot) => {
  const year = Number(text);
  if (text.length === 4) return year;
  return year <= pivot ? 2000 + year : 1900 + year;
};

const monthOf = (word) => {
  const key = String(word).toLowerCase().replace(/[^a-z]/g, "");
  return key.length >= 3 ? MONTHS.findIndex((month) => key.startsWith(month)) + 1 : 0;
};

const fromSerial = (serial) => new Date(EXCEL_EPOCH + serial * DAY_MS).toISOString().slice(0, 10);

const withoutTime = (text) => text.replace(/[ T]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*([AP]M|Z)?$/i, "").trim();

/**
 * Reads one cell. Returns { kind: "empty" }, { kind: "date", iso },
 * { kind: "parts", first, second, year } for a/b/y text, or { kind: "unreadable" }.
 * An unreadable value also comes back as "date" with iso "" when its parts
 * cannot form a day (February 31st).
 */
const readDateCell = (cell, { today, pivot }) => {
  if (cell && typeof cell === "object" && cell.date) return { kind: "date", iso: cell.date };
  const text = withoutTime(cellText(cell));
  if (!text) return { kind: "empty" };
  const yearPivot = pivotOf(today, pivot);

  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (match) return { kind: "date", iso: isoOf(+match[1], +match[2], +match[3]) };

  match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/);
  if (match) return { kind: "parts", first: +match[1], second: +match[2], year: fullYear(match[3], yearPivot) };

  match = text.match(/^([A-Za-z]+)\.?[\s-]+(\d{1,2})(?:st|nd|rd|th)?,?[\s-]+(\d{2}|\d{4})$/);
  if (match && monthOf(match[1])) return { kind: "date", iso: isoOf(fullYear(match[3], yearPivot), monthOf(match[1]), +match[2]) };

  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s-]+([A-Za-z]+)\.?,?[\s-]+(\d{2}|\d{4})$/);
  if (match && monthOf(match[2])) return { kind: "date", iso: isoOf(fullYear(match[3], yearPivot), monthOf(match[2]), +match[1]) };

  // A bare number is an Excel serial (a date cell saved as CSV), except a
  // 4-digit year on its own, which names no day.
  match = text.match(/^(\d{1,5})(?:\.0+)?$/);
  if (match) {
    const serial = Number(match[1]);
    const thisYear = Number(String(today).slice(0, 4));
    if (match[1].length === 4 && serial >= IMPORT_CONFIG.minBirthYear && serial <= thisYear) return { kind: "unreadable" };
    if (serial >= 1) return { kind: "date", iso: fromSerial(serial) };
  }
  return { kind: "unreadable" };
};

/** Decides the column's order from every a/b/y value in it. */
const detectDateOrder = (readings, chosenOrder) => {
  const parts = readings.filter((reading) => reading.kind === "parts");
  const dayFirstProven = parts.some((p) => p.first > 12 && p.second <= 12);
  const monthFirstProven = parts.some((p) => p.second > 12 && p.first <= 12);
  const mixed = dayFirstProven && monthFirstProven;
  const detected = mixed ? null : dayFirstProven ? "dayFirst" : monthFirstProven ? "monthFirst" : null;
  const order = chosenOrder || detected || IMPORT_CONFIG.defaultDateOrder;
  const source = chosenOrder ? "chosen" : detected ? "detected" : "default";
  return { order, source, mixed, hasNumericDates: parts.length > 0 };
};

const provesItsOwnOrder = (p) => p.first === p.second || p.first > 12 || p.second > 12;

/** "yyyy-mm-dd" for a reading, "" when it names no day, or "mixed" for an ambiguous row in a mixed file. */
const resolveReading = (reading, { order, mixed }) => {
  if (reading.kind === "date") return reading.iso;
  if (reading.kind !== "parts") return "";
  if (mixed && !provesItsOwnOrder(reading)) return "mixed";
  const ownOrder = mixed ? (reading.first > 12 ? "dayFirst" : "monthFirst") : order;
  const [month, day] = ownOrder === "dayFirst" ? [reading.second, reading.first] : [reading.first, reading.second];
  return isoOf(reading.year, month, day);
};

/** The not-eligible code for a resolved birth date, or null when it can be saved. */
const birthDateIssue = (iso, { today, minBirthYear = IMPORT_CONFIG.minBirthYear }) => {
  if (iso === "mixed") return "mixed_date_format";
  if (!iso) return "unreadable_dob";
  if (iso > today) return "future_dob";
  if (Number(iso.slice(0, 4)) < minBirthYear) return "too_old_dob";
  return null;
};

module.exports = { isoOf, readDateCell, detectDateOrder, resolveReading, birthDateIssue, pivotOf };
