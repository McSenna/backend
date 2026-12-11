"use strict";

// Finds the header row and matches its columns to resident fields by name, so
// the admin never maps columns by hand unless a required one is missing or two
// columns claim the same field.

const { IMPORT_CONFIG, IMPORT_FIELDS, REQUIRED_FIELDS } = require("./config");
const { cellText } = require("./text");

const SYNONYMS = Object.freeze({
  lastName: ["lastname", "surname", "familyname", "lname", "apelyido"],
  firstName: ["firstname", "givenname", "fname", "pangalan"],
  middleName: ["middlename", "mname", "middleinitial", "mi", "gitnangpangalan"],
  suffix: ["suffix", "ext", "extension", "nameextension"],
  dateOfBirth: ["dateofbirth", "birthdate", "birthday", "dob", "bday", "kapanganakan", "petsangkapanganakan"],
  sex: ["sex", "gender", "kasarian"],
  civilStatus: ["civilstatus", "maritalstatus", "status", "katayuangsibil"],
  purok: ["purok", "prk", "zone"],
  street: ["sitio", "street", "sitiostreet", "address", "kalye"],
});

// A header may carry a hint ("Date of Birth (MM/DD/YYYY)") or run on
// ("Purok/Sitio"). Those match by prefix, but only for words long enough not
// to swallow unrelated columns; "status" alone never matches by prefix.
const MIN_PREFIX = 5;
const NO_PREFIX = new Set(["status"]);

const normalizeHeader = (value) =>
  String(value ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "");

const withoutHints = (value) => String(value ?? "").split(/\r?\n/)[0].replace(/[([{].*?[)\]}]/g, " ");

/** The field a header names, and whether it matched a synonym exactly. */
const fieldOfHeader = (header) => {
  const keys = [...new Set([normalizeHeader(withoutHints(header)), normalizeHeader(header)])].filter(Boolean);
  for (const key of keys) {
    const field = IMPORT_FIELDS.find((name) => SYNONYMS[name].includes(key));
    if (field) return { field, exact: true };
  }
  let best = null;
  for (const field of IMPORT_FIELDS) {
    for (const word of SYNONYMS[field]) {
      if (word.length < MIN_PREFIX || NO_PREFIX.has(word)) continue;
      if (keys.some((key) => key.startsWith(word)) && (!best || word.length > best.length)) best = { field, length: word.length };
    }
  }
  return best ? { field: best.field, exact: false } : null;
};

/** Index of the row that names the most fields, among the first rows of the sheet; -1 when none names two. */
const detectHeaderRow = (table, searchRows = IMPORT_CONFIG.headerSearchRows) => {
  let best = { index: -1, hits: 1 };
  const limit = Math.min(table.length, searchRows);
  for (let index = 0; index < limit; index += 1) {
    const fields = new Set((table[index] || []).map((cell) => fieldOfHeader(cellText(cell))?.field).filter(Boolean));
    if (fields.size > best.hits) best = { index, hits: fields.size };
  }
  return best.index;
};

const candidatesOf = (headers) => {
  const byField = Object.fromEntries(IMPORT_FIELDS.map((field) => [field, { exact: [], prefix: [] }]));
  headers.forEach((header, index) => {
    const match = fieldOfHeader(header);
    if (match) byField[match.field][match.exact ? "exact" : "prefix"].push(index);
  });
  return byField;
};

const validOverride = (value, headers) => Number.isInteger(value) && value >= 0 && value < headers.length;

/**
 * Matches header names to fields. `overrides` holds the admin's answers for the
 * fields that needed one: a column index, or -1 for "not in my file" (optional
 * fields only). Returns the chosen column per field and what still needs an answer.
 */
const autoMapColumns = (headers, overrides = {}) => {
  const byField = candidatesOf(headers);
  const columns = {};
  const ambiguous = [];
  const chosen = new Set();

  for (const field of IMPORT_FIELDS) {
    const answer = overrides[field];
    if (validOverride(answer, headers)) { columns[field] = answer; chosen.add(answer); continue; }
    if (answer === -1 && !REQUIRED_FIELDS.includes(field)) columns[field] = -1;
  }
  // A column taken by one field leaves the others; repeat until nothing changes,
  // so a field left with one possible column takes it.
  const optionsOf = (field) => {
    const { exact, prefix } = byField[field];
    const free = (list) => list.filter((index) => !chosen.has(index));
    return free(exact).length ? free(exact) : free(prefix);
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const field of IMPORT_FIELDS) {
      if (field in columns) continue;
      const options = optionsOf(field);
      if (options.length === 1) { columns[field] = options[0]; chosen.add(options[0]); changed = true; }
    }
  }
  for (const field of IMPORT_FIELDS) {
    if (field in columns) continue;
    const options = optionsOf(field);
    if (options.length > 1) ambiguous.push({ field, options });
  }

  const pending = new Set(ambiguous.map((entry) => entry.field));
  const missing = REQUIRED_FIELDS.filter((field) => !(field in columns) && !pending.has(field));
  const claimed = new Set([...chosen, ...ambiguous.flatMap((entry) => entry.options)]);
  const ignored = headers.filter((header, index) => !claimed.has(index) && cellText(header) !== "").map(cellText);
  for (const field of IMPORT_FIELDS) if (columns[field] === undefined) columns[field] = -1;

  return { columns, missing, ambiguous, ignored, needsColumns: missing.length > 0 || ambiguous.length > 0 };
};

module.exports = { SYNONYMS, normalizeHeader, fieldOfHeader, detectHeaderRow, autoMapColumns };
