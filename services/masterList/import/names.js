"use strict";

// Names are stored as the person wrote them, cleaned. Only text typed entirely
// in capitals or entirely in lower case is re-cased, because "dela Cruz" and
// "De la Cruz" are both real spellings that a file may use on purpose.

const { cleanText } = require("./text");

// Lower case inside a name when re-casing ("DE LA CRUZ" becomes "De la Cruz").
const PARTICLES = new Set(["de", "del", "dela", "della", "delas", "delos", "la", "las", "los", "y", "van", "von", "der", "da", "di"]);

const SUFFIXES = Object.freeze({
  jr: "Jr.", junior: "Jr.", sr: "Sr.", senior: "Sr.",
  ii: "II", "2nd": "II", iii: "III", "3rd": "III", iv: "IV", "4th": "IV", v: "V", "5th": "V",
});
// "V" alone at the end of a first name is more often an initial than a suffix.
const TRAILING_SUFFIXES = new Set(["jr", "sr", "ii", "iii", "iv"]);

const suffixKeyOf = (value) => String(value ?? "").toLowerCase().replace(/[\s.,]/g, "");

const capitalizeWord = (word) =>
  word.toLocaleLowerCase("en").replace(/(^|[-'’])(\p{L})/gu, (_match, mark, letter) => mark + letter.toLocaleUpperCase("en"));

const fixCase = (text) => {
  const letters = text.replace(/[^\p{L}]/gu, "");
  if (!letters) return text;
  const isUpper = letters === letters.toLocaleUpperCase("en");
  const isLower = letters === letters.toLocaleLowerCase("en");
  if (!isUpper && !isLower) return text;
  return text
    .split(" ")
    .map((word, index) => (index > 0 && PARTICLES.has(word.toLocaleLowerCase("en")) ? word.toLocaleLowerCase("en") : capitalizeWord(word)))
    .join(" ");
};

const cleanName = (value) => fixCase(cleanText(value).replace(/\s*,\s*$/, ""));

/** "jr." -> "Jr.", "iii" -> "III"; anything unknown stays as typed. */
const normalizeSuffix = (value) => {
  const text = cleanText(value);
  return SUFFIXES[suffixKeyOf(text)] || text;
};

/** "Mark Tan Jr" -> { name: "Mark Tan", suffix: "Jr." }; no suffix found -> suffix "". */
const splitTrailingSuffix = (name) => {
  const words = name.split(" ");
  if (words.length < 2) return { name, suffix: "" };
  const key = suffixKeyOf(words[words.length - 1]);
  if (!TRAILING_SUFFIXES.has(key)) return { name, suffix: "" };
  return { name: words.slice(0, -1).join(" ").replace(/,$/, ""), suffix: SUFFIXES[key] };
};

/**
 * Cleans the four name cells. A suffix typed at the end of the first or last
 * name moves to the suffix field when that field is empty.
 */
const normalizeNames = ({ lastName, firstName, middleName, suffix }) => {
  const names = { lastName: cleanName(lastName), firstName: cleanName(firstName), middleName: cleanName(middleName), suffix: normalizeSuffix(suffix) };
  for (const field of ["firstName", "lastName"]) {
    if (names.suffix) break;
    const split = splitTrailingSuffix(names[field]);
    if (split.suffix) Object.assign(names, { [field]: split.name, suffix: split.suffix });
  }
  return names;
};

module.exports = { cleanName, normalizeSuffix, normalizeNames, fixCase, suffixKeyOf };
