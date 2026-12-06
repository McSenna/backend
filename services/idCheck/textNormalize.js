"use strict";

// Text helpers shared by the ID parser and the identity matcher. Pure: no I/O.

/** Upper case, accents dropped (Ñ becomes N), punctuation to spaces, single spaces. */
const normalizeText = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Letters and digits only, for ID numbers: "1234-5678 9012" becomes "123456789012". */
const compactAlnum = (value) => normalizeText(value).replace(/\s/g, "");

const tokensOf = (value) => normalizeText(value).split(" ").filter(Boolean);

// Characters OCR commonly confuses. Mapping both sides to one canonical form
// lets "0" in a name read as "O", and "O" in a number read as "0".
const TO_LETTER = { 0: "O", 1: "I", 5: "S", 8: "B", 2: "Z", 6: "G" };
const TO_DIGIT = { O: "0", Q: "0", D: "0", I: "1", L: "1", T: "1", S: "5", B: "8", Z: "2", G: "6" };

const asLetters = (value) => value.replace(/[0-9]/g, (ch) => TO_LETTER[ch] ?? ch);
const asDigits = (value) => value.replace(/[A-Z]/g, (ch) => TO_DIGIT[ch] ?? ch);

/** Damerau-Levenshtein (optimal string alignment) distance. */
const editDistance = (a, b) => {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d = Array.from({ length: rows }, (_, i) => [i, ...new Array(cols - 1).fill(0)]);
  for (let j = 0; j < cols; j += 1) d[0][j] = j;
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
};

module.exports = { normalizeText, compactAlnum, tokensOf, asLetters, asDigits, editDistance };
