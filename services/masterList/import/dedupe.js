"use strict";

// Duplicate checks. In the file: a later copy of an earlier row is skipped and
// the first copy stays. Against the masterlist: the same name and birth date is
// an exact match and can't be added; near misses are possible matches that the
// admin decides on (Skip by default). Existing residents are never changed.

const { keysOf, sameName, similarFirstName, nearBirthDate } = require("./matchKeys");

const canStillBeAdded = (row) => row.status === "ready";

/** Marks later copies of a row as duplicates of the first copy. Mutates and returns rows. */
const dedupeInFile = (rows) => {
  const seen = new Map();
  for (const row of rows) {
    if (!canStillBeAdded(row)) continue;
    const keys = keysOf(row.value);
    const bucket = `${keys.last}|${keys.first}|${keys.dob}`;
    const earlier = (seen.get(bucket) || []).find((entry) => sameName(entry.keys, keys));
    if (earlier) {
      row.status = "duplicate";
      row.match = { kind: "inFile", reason: "repeated_in_file", otherRow: earlier.rowNumber };
      continue;
    }
    seen.set(bucket, [...(seen.get(bucket) || []), { keys, rowNumber: row.rowNumber }]);
  }
  return rows;
};

// Strongest first: the first rule a candidate meets is its reason.
const RULES = [
  { kind: "exact", reason: "same_name_and_birth_date", test: (r, e) => sameName(r, e) && r.dob === e.dob && (!e.purok || r.purok === e.purok) },
  { kind: "possible", reason: "other_purok", test: (r, e) => sameName(r, e) && r.dob === e.dob },
  { kind: "possible", reason: "birth_date_near", test: (r, e) => sameName(r, e) && nearBirthDate(r.dob, e.dob) },
  { kind: "possible", reason: "first_name_similar", test: (r, e) => r.last === e.last && r.dob === e.dob && similarFirstName(r.first, e.first) },
];

/**
 * `existing` are masterlist residents sharing a last name with some row:
 * { masterResidentId, firstName, middleName, lastName, suffix, dateOfBirth
 * ("yyyy-mm-dd"), purok, isActive }. Mutates and returns rows.
 */
const matchMasterlist = (rows, existing) => {
  const byLast = new Map();
  for (const resident of existing) {
    const keys = keysOf(resident);
    byLast.set(keys.last, [...(byLast.get(keys.last) || []), { keys, resident }]);
  }
  for (const row of rows) {
    if (!canStillBeAdded(row)) continue;
    const keys = keysOf(row.value);
    const candidates = byLast.get(keys.last) || [];
    for (const rule of RULES) {
      const hit = candidates.find((candidate) => rule.test(keys, candidate.keys));
      if (!hit) continue;
      row.status = rule.kind === "exact" ? "duplicate" : "possible";
      row.match = { kind: rule.kind, reason: rule.reason, masterlistId: hit.resident.masterResidentId, existing: summaryOf(hit.resident) };
      if (rule.kind === "possible") row.decision = "skip";
      break;
    }
  }
  return rows;
};

// `id` lets the review open the existing record; it is the record key, never shown.
const summaryOf = (resident) => ({
  id: resident._id ? String(resident._id) : "",
  masterResidentId: resident.masterResidentId,
  lastName: resident.lastName,
  firstName: resident.firstName,
  middleName: resident.middleName || "",
  suffix: resident.suffix || "",
  dateOfBirth: resident.dateOfBirth,
  purok: resident.purok || "",
  isActive: resident.isActive !== false,
});

module.exports = { dedupeInFile, matchMasterlist };
