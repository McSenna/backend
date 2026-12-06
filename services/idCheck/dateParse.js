"use strict";

// Finds calendar dates in OCR text, in the layouts Philippine IDs print.
// Pure: no I/O. Every result is a "YYYY-MM-DD" key.

const MONTHS = {
  JAN: 1, JANUARY: 1, ENERO: 1,
  FEB: 2, FEBRUARY: 2, PEBRERO: 2,
  MAR: 3, MARCH: 3, MARSO: 3,
  APR: 4, APRIL: 4, ABRIL: 4,
  MAY: 5, MAYO: 5,
  JUN: 6, JUNE: 6, HUNYO: 6,
  JUL: 7, JULY: 7, HULYO: 7,
  AUG: 8, AUGUST: 8, AGOSTO: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9, SETYEMBRE: 9,
  OCT: 10, OCTOBER: 10, OKTUBRE: 10,
  NOV: 11, NOVEMBER: 11, NOBYEMBRE: 11,
  DEC: 12, DECEMBER: 12, DISYEMBRE: 12,
};

const MONTH_WORDS = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

const pad = (n) => String(n).padStart(2, "0");

const toKey = (year, month, day) => {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || y < 1900 || y > 2100) return null;
  if (!(m >= 1 && m <= 12)) return null;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (!(d >= 1 && d <= last)) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
};

// OCR reads "O" for 0 and "I"/"l" for 1 inside numbers; fix only within digit runs.
const fixDigits = (text) =>
  text.replace(/[0-9OIl|]{1,4}(?=[\s/.\-,]|$)/g, (run) => (/[0-9]/.test(run) ? run.replace(/O/g, "0").replace(/[Il|]/g, "1") : run));

const PATTERNS = [
  // 2000/01/15, 2000-01-15, 2000.01.15
  { re: /\b(\d{4})[/.\-](\d{1,2})[/.\-](\d{1,2})\b/g, order: ["y", "m", "d"] },
  // 01/15/2000 (month first, the Philippine convention)
  { re: /\b(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})\b/g, order: ["m", "d", "y"] },
  // JANUARY 15, 2000 or JAN 15 2000
  { re: new RegExp(`\\b(${MONTH_WORDS})\\.?\\s+(\\d{1,2}),?\\s+(\\d{4})\\b`, "g"), order: ["mw", "d", "y"] },
  // 15 JANUARY 2000 or 15 JAN 2000
  { re: new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_WORDS})\\.?,?\\s+(\\d{4})\\b`, "g"), order: ["d", "mw", "y"] },
];

/** Every date in the text, in the order they appear, each once. */
const findDates = (rawText) => {
  const text = fixDigits(String(rawText ?? "")).toUpperCase();
  const found = [];
  for (const { re, order } of PATTERNS) {
    for (const match of text.matchAll(re)) {
      const parts = {};
      order.forEach((name, i) => {
        parts[name] = match[i + 1];
      });
      const month = parts.mw ? MONTHS[parts.mw] : parts.m;
      const key = toKey(parts.y, month, parts.d);
      // Day-first numeric dates are tried as a fallback when month-first is impossible.
      const swapped = !key && order[0] === "m" ? toKey(parts.y, parts.d, parts.m) : null;
      const result = key ?? swapped;
      if (result) found.push({ key: result, index: match.index });
    }
  }
  found.sort((a, b) => a.index - b.index);
  return [...new Set(found.map((item) => item.key))];
};

module.exports = { findDates, toKey };
