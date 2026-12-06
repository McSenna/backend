"use strict";

// Checks one photo of an ID: quality first, and for the front, an OCR read.
// The result goes back to the app with a sealed token that compare and
// register can trust. Nothing is stored and no photo is written to disk.

const sharp = require("sharp");
const logger = require("../../utils/logger");
const { decodePhoto, ocrCopy } = require("./photoDecode");
const { measurePhoto, gradePhoto, isReadableGrade, PROBLEM_ORDER } = require("./imageQuality");
const { readText, OcrBusyError, OcrTimeoutError } = require("./ocrEngine");
const { parseIdText } = require("./idTextParser");
const { seal, photoHash } = require("./checkToken");
const { ID_MATCH_RULES } = require("../../config/idCheck");

/** Fields the app may use to fill the form. Confidence stays on the server. */
const PREFILL_FIELDS = ["firstName", "middleName", "lastName", "suffix", "birthDate", "sex", "address", "idNumber", "idType", "expiryDate"];

// Words cut by the photo's edge mean part of the ID is outside the photo.
const EDGE_MARGIN = 0.01;
const wordsCutAtEdge = (lines, width, height) =>
  lines
    .flatMap((line) => line.words)
    .some(({ text, confidence, bbox }) => {
      if (String(text).trim().length < 3 || confidence < 60) return false;
      const mx = width * EDGE_MARGIN;
      const my = height * EDGE_MARGIN;
      return bbox.x0 <= mx || bbox.y0 <= my || bbox.x1 >= width - mx || bbox.y1 >= height - my;
    });

const readFront = async (buffer) => {
  const copy = await ocrCopy(buffer);
  const { width, height } = await sharp(copy).metadata();
  try {
    const ocr = await readText(copy);
    const { fields, text } = parseIdText(ocr.lines);
    const readable = ocr.wordCount >= ID_MATCH_RULES.minWords && ocr.confidence >= ID_MATCH_RULES.minPageConfidence;
    return {
      status: readable ? "read" : "unreadable",
      cut: wordsCutAtEdge(ocr.lines, width, height),
      extraction: { fields, text, confidence: ocr.confidence, wordCount: ocr.wordCount },
    };
  } catch (error) {
    if (!(error instanceof OcrBusyError) && !(error instanceof OcrTimeoutError)) {
      logger.warn("ID read failed", { errorName: error?.name });
    }
    return { status: "unavailable", cut: false, extraction: null };
  }
};

const prefillOf = (extraction) =>
  Object.fromEntries(PREFILL_FIELDS.filter((key) => extraction?.fields?.[key]).map((key) => [key, extraction.fields[key].value]));

const withProblem = (quality, problem) => ({
  status: "poor",
  problems: [...new Set([...quality.problems, problem])].sort((a, b) => PROBLEM_ORDER.indexOf(a) - PROBLEM_ORDER.indexOf(b)),
});

/**
 * side: "front" or "back"; image: data URI or base64.
 * Returns { side, quality: { status, problems }, read: { status, fields }, token, sha }.
 * `read.status` is "read", "unreadable", "unavailable" (reader busy or down) or
 * "skipped" (the back is not read). `token` is null when the photo must be retaken.
 */
const checkPhoto = async ({ side, image }) => {
  const decoded = await decodePhoto(image);
  if (!decoded.ok) {
    return { side, quality: { status: "rejected", problems: [decoded.problem] }, read: { status: "skipped", fields: {} }, token: null, sha: null };
  }
  const graded = gradePhoto(measurePhoto(decoded.grey, decoded.original));
  let quality = { status: graded.status, problems: graded.problems };
  const sha = photoHash(decoded.buffer);
  if (!isReadableGrade(quality.status)) return { side, quality, read: { status: "skipped", fields: {} }, token: null, sha };

  let read = { status: "skipped", cut: false, extraction: null };
  if (side === "front") read = await readFront(decoded.buffer);
  if (read.cut) quality = withProblem(quality, "cropped");
  if (!isReadableGrade(quality.status)) return { side, quality, read: { status: "skipped", fields: {} }, token: null, sha };

  const token = seal({ side, sha, quality, read: { status: read.status, extraction: read.extraction } });
  return { side, quality, read: { status: read.status, fields: prefillOf(read.extraction) }, token, sha };
};

module.exports = { checkPhoto };
