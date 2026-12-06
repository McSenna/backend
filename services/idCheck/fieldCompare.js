"use strict";

// One comparison per kind of field: typed value against what the ID shows.
// Results: "match", "uncertain" (close, or OCR may have misread), "mismatch",
// "missing" (the ID did not show it) and "skipped" (nothing to compare).
// Pure: no I/O.

const { normalizeText, tokensOf, asLetters, editDistance } = require("./textNormalize");
const { findDates } = require("./dateParse");

const sameToken = (a, b) => a === b || asLetters(a) === asLetters(b);
const closeToken = (a, b) => Math.min(a.length, b.length) >= 5 && editDistance(asLetters(a), asLetters(b)) <= 1;

const tokenResult = (typed, shown) => {
  if (shown.some((token) => sameToken(typed, token))) return "match";
  if (shown.some((token) => closeToken(typed, token))) return "uncertain";
  return "mismatch";
};

const worst = (results) => {
  for (const level of ["mismatch", "uncertain"]) if (results.includes(level)) return level;
  return "match";
};

/**
 * Names. A first name may be only the first of several given names on the ID,
 * so typed words must all appear; a last name must have the same words.
 */
const compareName = (typedValue, shownValue, textTokens, { exact }) => {
  const typed = tokensOf(typedValue);
  if (typed.length === 0) return shownValue ? "uncertain" : "skipped";
  if (!shownValue) {
    const inText = worst(typed.map((token) => tokenResult(token, textTokens)));
    return inText === "mismatch" ? "missing" : inText;
  }
  const shown = tokensOf(shownValue);
  const result = worst(typed.map((token) => tokenResult(token, shown)));
  if (exact && result === "match" && shown.length !== typed.length) return "uncertain";
  return result;
};

/** A middle name may be printed as an initial only. */
const compareMiddleName = (typedValue, shownValue, textTokens) => {
  const typed = normalizeText(typedValue);
  const shown = normalizeText(shownValue);
  if (!typed && !shown) return "skipped";
  if (!typed) return "uncertain";
  if (shown && shown.replace(/\s/g, "").length === 1) return shown[0] === typed[0] ? "match" : "mismatch";
  return compareName(typedValue, shownValue, textTokens, { exact: true });
};

const compareSuffix = (typedValue, shownValue) => {
  const typed = normalizeText(typedValue);
  const shown = normalizeText(shownValue);
  if (!typed && !shown) return "skipped";
  if (!typed || !shown) return "uncertain";
  return typed === shown ? "match" : "mismatch";
};

const compareBirthDate = (typedKey, shownKey, text) => {
  if (!typedKey) return "skipped";
  if (shownKey) return typedKey === shownKey ? "match" : "mismatch";
  return findDates(text).includes(typedKey) ? "match" : "missing";
};

module.exports = { compareName, compareMiddleName, compareSuffix, compareBirthDate };
