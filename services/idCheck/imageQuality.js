"use strict";

// Grades a photo of one side of an ID from its pixels. Pure: no I/O. The grade
// is "excellent" or "acceptable" (read it) or "poor" or "rejected" (retake).

const { ID_QUALITY_RULES: RULES } = require("../../config/idCheck");
const { edgeThreshold, laplacian, lightStats, contentBox, sharpness, borderEdgeShare } = require("./pixelMeasures");

/** Problems in the order a resident should fix them. */
const PROBLEM_ORDER = ["corrupted", "unsupported", "too_small", "dark", "overexposed", "glare", "too_far", "cropped", "blurry"];

const sortProblems = (problems) => [...problems].sort((a, b) => PROBLEM_ORDER.indexOf(a) - PROBLEM_ORDER.indexOf(b));

/** Measures the photo. `original` is its size before it was scaled for measuring. */
const measurePhoto = (grey, original) => {
  const lap = laplacian(grey);
  const light = lightStats(grey);
  const edge = edgeThreshold(lap);
  const box = contentBox(lap, grey.width, grey.height, edge);
  return {
    shortSide: Math.min(original.width, original.height),
    mean: Math.round(light.mean),
    clippedShare: round(light.clippedShare),
    crushedShare: round(light.crushedShare),
    contentShare: round(box.share),
    sharpness: Math.round(sharpness(lap, grey.width, box)),
    borderEdgeShare: round(borderEdgeShare(lap, grey.width, grey.height, edge)),
  };
};

const round = (value) => Math.round(value * 1000) / 1000;

/** Turns measurements into a grade and the problems behind it. */
const gradePhoto = (m) => {
  if (m.shortSide < RULES.minShortSide) return { status: "rejected", problems: ["too_small"], measures: m };
  const problems = [];
  if (m.mean < RULES.darkMean || m.crushedShare > RULES.maxCrushedShare) problems.push("dark");
  else if (m.mean > RULES.brightMean) problems.push("overexposed");
  else if (m.clippedShare > RULES.maxClippedShare) problems.push("glare");
  const blurry = m.sharpness < RULES.blurPoor;
  // A blurred photo has no crisp print to find, so "too far" would be a wrong guess.
  if (!blurry && m.contentShare < RULES.minContentShare) problems.push("too_far");
  if (m.borderEdgeShare > RULES.maxBorderEdgeShare) problems.push("cropped");
  if (blurry) problems.push("blurry");
  if (problems.length > 0) return { status: "poor", problems: sortProblems(problems), measures: m };
  const nearLimit =
    m.sharpness < RULES.blurGood ||
    m.mean < RULES.darkMean + 20 ||
    m.mean > RULES.brightMean - 15 ||
    m.shortSide < RULES.minShortSide * 1.4;
  return { status: nearLimit ? "acceptable" : "excellent", problems: [], measures: m };
};

const isReadableGrade = (status) => status === "excellent" || status === "acceptable";

module.exports = { measurePhoto, gradePhoto, isReadableGrade, PROBLEM_ORDER };
