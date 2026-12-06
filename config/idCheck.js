"use strict";

// Limits and thresholds for the registration ID check: photo quality, OCR and
// matching. Thresholds were tuned on generated test IDs (tests/unit/idCheck*.test.js);
// change them here only, and rerun those tests.

/** Photos the check accepts. PDF scans are not read; the app sends JPG or PNG. */
const ID_PHOTO_MIMES = ["image/jpeg", "image/png"];

const ID_QUALITY_RULES = {
  /** Below this short side a photo is refused as too small to read. */
  minShortSide: 480,
  /** Long side the photo is scaled to before it is measured, so scores compare. */
  analysisLongSide: 800,
  /** Variance of the Laplacian: below `blurPoor` is blurry, below `blurGood` only acceptable. */
  blurPoor: 120,
  blurGood: 260,
  /** Mean brightness (0 to 255) of the photo. */
  darkMean: 55,
  brightMean: 215,
  /** Share of pixels that are pure white: glare or a washed-out photo. */
  maxClippedShare: 0.25,
  /** Share of pixels that are near black. */
  maxCrushedShare: 0.45,
  /** Share of strong edges in a 2% strip at any edge: text running off the photo. */
  maxBorderEdgeShare: 0.03,
  /** The text and edges must cover at least this share of the photo, or the ID is too far away. */
  minContentShare: 0.1,
};

const ID_OCR_RULES = {
  /** Long side of the copy Tesseract reads. Larger is slower with little gain. */
  readLongSide: 1800,
  /** One read at a time on the 512 MB server; more than this waiting is refused. */
  maxQueued: 3,
  /** A read that runs longer than this is abandoned. */
  timeoutMs: 60_000,
  /** The worker is closed after this long idle, to give its memory back. */
  idleCloseMs: 3 * 60_000,
};

const ID_MATCH_RULES = {
  /** A page with fewer words or lower confidence than this is unreadable. */
  minWords: 6,
  minPageConfidence: 0.45,
  /** A mismatch read with lower confidence counts as uncertain, not failed. */
  minMismatchConfidence: 0.5,
};

/** How long a photo's check result stays usable for compare and register. */
const ID_CHECK_TOKEN_TTL_MS = 45 * 60_000;

/** The longest ID number accepted from the form. */
const ID_NUMBER_MAX = 30;

module.exports = {
  ID_PHOTO_MIMES,
  ID_QUALITY_RULES,
  ID_OCR_RULES,
  ID_MATCH_RULES,
  ID_CHECK_TOKEN_TTL_MS,
  ID_NUMBER_MAX,
};
