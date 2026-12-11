"use strict";

// Comparison keys for duplicate checks. They are never stored or shown. Accents
// fold ("Peña" = "Pena"), and spaces and punctuation drop out, so "dela Cruz",
// "De La Cruz" and "Delacruz" compare equal. The last and first name keys are
// the same as the masterlist's own matchKeys, so the database can be searched
// by them directly.

const { looseName } = require("../normalize");
const { suffixKeyOf } = require("./names");

const SUFFIX_KEYS = Object.freeze({ junior: "jr", senior: "sr", "2nd": "ii", "3rd": "iii", "4th": "iv", "5th": "v" });

const keysOf = ({ lastName, firstName, middleName, suffix, dateOfBirth, purok }) => {
  const suffixKey = suffixKeyOf(suffix);
  return {
    last: looseName(lastName),
    first: looseName(firstName),
    middleInitial: looseName(middleName).slice(0, 1),
    suffix: SUFFIX_KEYS[suffixKey] || suffixKey,
    dob: dateOfBirth || "",
    purok: purok || "",
  };
};

/** Equal, or one side left empty. */
const compatible = (a, b) => !a || !b || a === b;

const sameName = (a, b) => a.last === b.last && a.first === b.first && compatible(a.middleInitial, b.middleInitial) && compatible(a.suffix, b.suffix);

const editDistanceAtMostOne = (a, b) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};

const jaroWinkler = (a, b) => {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aHits = new Array(a.length).fill(false);
  const bHits = new Array(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i += 1) {
    for (let j = Math.max(0, i - window); j < Math.min(b.length, i + window + 1); j += 1) {
      if (bHits[j] || a[i] !== b[j]) continue;
      aHits[i] = true; bHits[j] = true; matches += 1;
      break;
    }
  }
  if (!matches) return 0;
  let transpositions = 0;
  let k = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (!aHits[i]) continue;
    while (!bHits[k]) k += 1;
    if (a[i] !== b[k]) transpositions += 1;
    k += 1;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && a[prefix] === b[prefix]) prefix += 1;
  return jaro + prefix * 0.1 * (1 - jaro);
};

const SIMILAR_FIRST_NAME = 0.92;
const similarFirstName = (a, b) => a !== b && Boolean(a && b) && (editDistanceAtMostOne(a, b) || jaroWinkler(a, b) >= SIMILAR_FIRST_NAME);

const DAY_MS = 24 * 60 * 60 * 1000;
const daysApart = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS;

/** 1 day apart, or the same day with day and month swapped ("1990-04-05" vs "1990-05-04"). */
const nearBirthDate = (a, b) => {
  if (!a || !b || a === b) return false;
  if (daysApart(a, b) === 1) return true;
  const [ay, am, ad] = a.split("-");
  const [by, bm, bd] = b.split("-");
  return ay === by && am === bd && ad === bm;
};

module.exports = { keysOf, compatible, sameName, editDistanceAtMostOne, jaroWinkler, similarFirstName, nearBirthDate };
