"use strict";

// Field labels printed on Philippine IDs, English and Filipino, as they read after
// normalizeText ("Apelyido/Last Name" becomes "APELYIDO LAST NAME"). Matching
// forgives what OCR does to small print: a word glued to the one before it
// ("PANGALARVGIVEN") and one wrong letter in a long word ("MIDDIE"). Pure: no I/O.

const { editDistance } = require("./textNormalize");

const LABELS = {
  lastName: ["LAST NAME", "SURNAME", "APELYIDO"],
  firstName: ["GIVEN NAMES", "GIVEN NAME", "FIRST NAME", "MGA PANGALAN", "PANGALAN"],
  middleName: ["MIDDLE NAME", "GITNANG APELYIDO"],
  birthDate: ["DATE OF BIRTH", "BIRTH DATE", "BIRTHDATE", "PETSA NG KAPANGANAKAN", "DOB"],
  sex: ["SEX", "KASARIAN"],
  address: ["ADDRESS", "TIRAHAN"],
  expiryDate: ["EXPIRATION DATE", "EXPIRY DATE", "DATE OF EXPIRY", "VALID UNTIL", "PETSA NG PAGKAWALANG BISA"],
};

// Words that never belong to a name, so a label or header line is not read as one.
const NOT_A_NAME = new Set([
  "NAME", "NAMES", "DATE", "BIRTH", "REPUBLIKA", "REPUBLIC", "PILIPINAS", "PHILIPPINES", "PHILIPPINE",
  "CARD", "IDENTIFICATION", "LICENSE", "ADDRESS", "SEX", "NATIONALITY", "SIGNATURE", "VALID", "UNTIL",
  "EXPIRATION", "NUMBER", "NO", "PCN", "CRN", "TIN", "OFFICE", "TRANSPORTATION", "LAND", "OF",
]);

const ALL_LABELS = Object.values(LABELS).flat().sort((a, b) => b.length - a.length);

const close = (a, b) => b.length >= 5 && Math.abs(a.length - b.length) <= 1 && editDistance(a, b) <= 1;

// A phrase's first word may have garbage glued in front, its last word garbage after.
const sameWord = (seen, wanted, first, last) => {
  if (seen === wanted || close(seen, wanted)) return true;
  if (wanted.length < 4 || seen.length <= wanted.length) return false;
  if (first && (seen.endsWith(wanted) || close(seen.slice(-wanted.length), wanted))) return true;
  return last && (seen.startsWith(wanted) || close(seen.slice(0, wanted.length), wanted));
};

/** Where the phrase starts in the line's words, or -1. */
const findPhrase = (words, phrase) => {
  const wanted = phrase.split(" ");
  for (let start = 0; start + wanted.length <= words.length; start += 1) {
    if (wanted.every((word, i) => sameWord(words[start + i], word, i === 0, i === wanted.length - 1))) return start;
  }
  return -1;
};

const wordsOf = (normalizedLine) => normalizedLine.split(" ").filter(Boolean);

const hasPhrase = (normalizedLine, phrase) => findPhrase(wordsOf(normalizedLine), phrase) >= 0;

const labelsIn = (normalizedLine, field) => LABELS[field].filter((phrase) => hasPhrase(normalizedLine, phrase));

const isLabelLine = (normalizedLine) => ALL_LABELS.some((phrase) => hasPhrase(normalizedLine, phrase));

/** The words of a line after every label phrase is taken out. */
const stripLabels = (normalizedLine) => {
  const words = wordsOf(normalizedLine);
  for (const phrase of ALL_LABELS) {
    let at = findPhrase(words, phrase);
    while (at >= 0) {
      words.splice(at, phrase.split(" ").length);
      at = findPhrase(words, phrase);
    }
  }
  return words.join(" ");
};

// Label words left behind when OCR glued two labels together.
const RESIDUE = new Set([...NOT_A_NAME, "MGA", "NG", "PETSA", "GITNANG", "GIVEN", "FIRST", "LAST", "MIDDLE"]);

/** Whether what is left of a label line is only label leftovers, not a value. */
const isLabelResidue = (text) => text.split(" ").filter(Boolean).every((word) => word.length < 2 || RESIDUE.has(word));

const looksLikeName = (value) => {
  const words = value.split(" ").filter(Boolean);
  if (words.length === 0 || value.length > 60) return false;
  if (!/^[A-Z][A-Z\s'.-]*$/.test(value)) return false;
  return !words.some((word) => NOT_A_NAME.has(word));
};

module.exports = { LABELS, labelsIn, isLabelLine, isLabelResidue, stripLabels, looksLikeName, hasPhrase };
