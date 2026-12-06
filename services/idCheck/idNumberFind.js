"use strict";

// Finds the ID number in OCR lines. Pure: no I/O.

const { asDigits } = require("./textNormalize");
const { shapeFor } = require("./idTypes");
const { hasPhrase } = require("./idLabels");

// A token that is mostly digits is a number OCR misread ("12O4" is "1204").
const repairDigits = (normalized) =>
  normalized
    .split(" ")
    .map((token) => {
      const digits = (token.match(/[0-9]/g) ?? []).length;
      return digits >= 3 && digits / token.length >= 0.6 ? asDigits(token) : token;
    })
    .join(" ");

const result = (value, confidence) => ({ value: value.replace(/\s/g, ""), confidence: Math.round(confidence * 100) / 100 });

/** The number next to its label first, then the first number with the right shape anywhere. */
const findIdNumber = (lines, idType) => {
  const { pattern, labels } = shapeFor(idType);
  const repaired = lines.map((line) => ({ ...line, fixed: repairDigits(line.norm) }));
  for (let i = 0; i < repaired.length; i += 1) {
    const label = labels.find((phrase) => hasPhrase(repaired[i].norm, phrase));
    if (!label) continue;
    const sameLine = repaired[i].fixed.split(label).slice(1).join(" ");
    const near = `${sameLine} ${repaired[i + 1]?.fixed ?? ""}`;
    const match = near.match(pattern);
    if (match) return result(match[0], repaired[i].confidence);
  }
  if (!idType) return null;
  for (const line of repaired) {
    const match = line.fixed.match(pattern);
    if (match) return result(match[0], line.confidence);
  }
  return null;
};

module.exports = { findIdNumber, repairDigits };
