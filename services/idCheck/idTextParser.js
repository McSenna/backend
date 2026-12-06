"use strict";

// Turns OCR lines from the front of an ID into identity fields, each with the OCR
// confidence (0 to 1) of the line it came from. Pure: no I/O. A field that cannot
// be found is left out rather than guessed.

const { normalizeText, asLetters } = require("./textNormalize");
const { findDates } = require("./dateParse");
const { detectIdType } = require("./idTypes");
const { findIdNumber } = require("./idNumberFind");
const { labelsIn, isLabelLine, isLabelResidue, stripLabels, looksLikeName, hasPhrase } = require("./idLabels");

const SUFFIX = /\s(JR|SR|II|III|IV)$/;
const SUFFIX_LABEL = { JR: "Jr.", SR: "Sr.", II: "II", III: "III", IV: "IV" };

const prepare = (lines) =>
  lines
    .map((line) => ({ raw: String(line.text ?? ""), norm: normalizeText(line.text), confidence: (line.confidence ?? 0) / 100 }))
    .filter((line) => line.norm.length > 0);

const field = (value, confidence) => ({ value, confidence: Math.round(confidence * 100) / 100 });

/** The value printed with a label: after it on the same line, or on the next line. */
const valueAfterLabel = (lines, fieldName) => {
  for (let i = 0; i < lines.length; i += 1) {
    if (labelsIn(lines[i].norm, fieldName).length === 0) continue;
    const sameLine = stripLabels(lines[i].norm);
    if (!isLabelResidue(sameLine)) return { text: sameLine, raw: lines[i].raw, confidence: lines[i].confidence, index: i };
    const next = lines[i + 1];
    if (next && !isLabelLine(next.norm)) return { text: next.norm, raw: next.raw, confidence: next.confidence, index: i + 1 };
  }
  return null;
};

const nameField = (lines, fieldName) => {
  const found = valueAfterLabel(lines, fieldName);
  if (!found) return null;
  const value = asLetters(found.text);
  return looksLikeName(value) ? field(value, found.confidence) : null;
};

// Driver's licenses print "Last Name, First Name, Middle Name" over "DELA CRUZ, JUAN SANTOS".
const combinedName = (lines) => {
  const index = lines.findIndex((line) => hasPhrase(line.norm, "LAST NAME") && hasPhrase(line.norm, "FIRST NAME"));
  const next = index >= 0 ? lines[index + 1] : null;
  if (!next || !next.raw.includes(",")) return null;
  const [last, rest = ""] = next.raw.split(",").map((part) => asLetters(normalizeText(part)));
  const [first, ...middle] = rest.split(" ").filter(Boolean);
  if (!looksLikeName(last) || !first) return null;
  // With no third label the last word of the given names is the middle name.
  const given = middle.length > 0 ? [first, ...middle.slice(0, -1)].join(" ") : first;
  return {
    lastName: field(last, next.confidence),
    firstName: field(given, next.confidence),
    ...(middle.length > 0 ? { middleName: field(middle[middle.length - 1], next.confidence) } : {}),
  };
};

const splitSuffix = (fields) => {
  for (const key of ["firstName", "lastName"]) {
    const match = fields[key]?.value.match(SUFFIX);
    if (match) {
      fields.suffix = field(SUFFIX_LABEL[match[1]], fields[key].confidence);
      fields[key] = field(fields[key].value.replace(SUFFIX, ""), fields[key].confidence);
    }
  }
};

const dateField = (lines, fieldName) => {
  const found = valueAfterLabel(lines, fieldName);
  if (!found) return null;
  const [key] = findDates(found.raw);
  if (key) return field(key, found.confidence);
  const next = lines[found.index + 1];
  const [nextKey] = next ? findDates(next.raw) : [];
  return nextKey ? field(nextKey, next.confidence) : null;
};

const sexField = (lines) => {
  for (let i = 0; i < lines.length; i += 1) {
    if (labelsIn(lines[i].norm, "sex").length === 0) continue;
    // "SEX M" on one line, or a column layout with the letter on the line below.
    const sameLine = lines[i].norm.match(/\b(?:SEX|KASARIAN)\s+(MALE|FEMALE|LALAKI|BABAE|M|F)\b/);
    const below = lines[i + 1]?.norm.match(/(?:^|\s)(MALE|FEMALE|LALAKI|BABAE|M|F)(?=\s|$)/);
    const match = sameLine ?? below;
    if (match) return field(/^(F|FEMALE|BABAE)$/.test(match[1]) ? "female" : "male", lines[i].confidence);
  }
  return null;
};

const addressField = (lines) => {
  const found = valueAfterLabel(lines, "address");
  if (!found) return null;
  const parts = [found.text];
  const after = lines[found.index + 1];
  if (after && !isLabelLine(after.norm)) parts.push(after.norm);
  return field(parts.join(" "), found.confidence);
};

/** Reads identity fields from OCR lines. Unknown fields are absent, never guessed. */
const parseIdText = (ocrLines, selectedIdType = "") => {
  const lines = prepare(ocrLines);
  const text = lines.map((line) => line.raw).join("\n");
  const fields = {};
  const detectedType = detectIdType(text);
  const set = (key, value) => {
    if (value) fields[key] = value;
  };
  // A combined "Last Name, First Name" line wins: its labels would also match one by one.
  const combined = combinedName(lines);
  for (const key of ["lastName", "firstName", "middleName"]) set(key, combined ? (combined[key] ?? null) : nameField(lines, key));
  splitSuffix(fields);
  set("birthDate", dateField(lines, "birthDate"));
  set("expiryDate", dateField(lines, "expiryDate"));
  set("sex", sexField(lines));
  set("address", addressField(lines));
  set("idNumber", findIdNumber(lines, detectedType || selectedIdType));
  if (detectedType) fields.idType = field(detectedType, 1);
  return { fields, text };
};

module.exports = { parseIdText };
