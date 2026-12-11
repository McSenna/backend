"use strict";

// Sex, civil status and purok come in many spellings, in English and Filipino.
// Each reader returns the stored value, or "" when the text cannot be read with
// certainty; the caller turns "" into an issue.

const { PUROK_OPTIONS } = require("../../../config/residency");
const { cleanText } = require("./text");

const keyOf = (value) => cleanText(value).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "");

const SEX = Object.freeze({ m: "male", male: "male", lalaki: "male", f: "female", female: "female", babae: "female" });

const CIVIL_STATUS = Object.freeze({
  single: "single", walangasawa: "single", binata: "single", dalaga: "single",
  married: "married", kasal: "married", mayasawa: "married",
  widow: "widowed", widowed: "widowed", widower: "widowed", biyudo: "widowed", biyuda: "widowed", balo: "widowed",
  separated: "separated", legallyseparated: "separated", hiwalay: "separated",
  livein: "single_live_in", singlelivein: "single_live_in", singlelivingin: "single_live_in", commonlaw: "single_live_in",
  soloparent: "single_solo_parent", singlesoloparent: "single_solo_parent",
});

const readSex = (value) => SEX[keyOf(value)] || "";
const readCivilStatus = (value) => CIVIL_STATUS[keyOf(value)] || "";

// "Purok 2, Pangulo" -> purok 2 has sitio "Pangulo". Built from the barangay's own list.
const SITIOS = PUROK_OPTIONS.reduce((map, option) => {
  const [purok, sitio] = option.split(",").map((part) => part.trim());
  const number = Number(purok.replace(/\D/g, ""));
  map.set(number, [...(map.get(number) || []), sitio].filter(Boolean));
  return map;
}, new Map());

const PUROK_TEXT = /^(?:purok|prk|pk|p|zone)?\s*[.#:-]?\s*(\d{1,2})(?![\d/])\s*[,.:-]?\s*(.*)$/i;

/**
 * "6", "P6", "Prk. 6", "Purok-6", "purok 6" -> { purok: "Purok 6", rest: "" }.
 * Text after the number ("Purok 6, West San Jose") comes back as `rest`.
 * `known` is false when the number is not one of the barangay's puroks.
 */
const readPurok = (value) => {
  const text = cleanText(value);
  if (!text) return { purok: "", rest: "", known: false, empty: true };
  const match = text.match(PUROK_TEXT);
  if (!match) return { purok: "", rest: "", known: false, empty: false };
  const number = Number(match[1]);
  return { purok: `Purok ${number}`, rest: cleanText(match[2]), known: SITIOS.has(number), empty: false };
};

const sitiosOf = (purok) => SITIOS.get(Number(String(purok).replace(/\D/g, ""))) || [];

/**
 * The street or sitio to store: the file's own value, else text that followed
 * the purok number, else the purok's sitio when it has exactly one (as the Add
 * resident form fills it in).
 */
const streetFor = ({ purok, rest, street }) => {
  const typed = cleanText(street);
  if (typed) return typed;
  if (rest) return rest;
  const sitios = sitiosOf(purok);
  return sitios.length === 1 ? sitios[0] : "";
};

/** "Purok 4, Gumihan": the one address line the masterlist stores. */
const addressOf = ({ purok, street }) => [purok, street].filter(Boolean).join(", ");

/** "Purok 4" from a stored address, or "" when it does not start with one. */
const purokOfAddress = (address) => {
  const match = /^\s*purok\s*(\d{1,2})\b/i.exec(String(address ?? ""));
  return match ? `Purok ${Number(match[1])}` : "";
};

module.exports = { readSex, readCivilStatus, readPurok, streetFor, addressOf, purokOfAddress, sitiosOf };
