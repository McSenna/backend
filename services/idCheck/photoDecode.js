"use strict";

// Decodes an uploaded ID photo with sharp: the type check, the greyscale copy
// that is measured, and the copy Tesseract reads. Nothing is written to disk.

const sharp = require("sharp");
const { decodeIdDocument } = require("../storage/base64Document");
const { ID_PHOTO_MIMES, ID_QUALITY_RULES, ID_OCR_RULES } = require("../../config/idCheck");

// A phone photo is far below this; anything larger is refused before decoding.
const MAX_PIXELS = 50_000_000;

const open = (buffer) => sharp(buffer, { failOn: "error", limitInputPixels: MAX_PIXELS }).rotate();

/**
 * Decodes a data URI or base64 string. Returns { ok: false, problem } for a file
 * that is not a readable JPG or PNG, so the caller can say so instead of failing.
 */
const decodePhoto = async (input) => {
  let decoded;
  try {
    decoded = decodeIdDocument(input);
  } catch (error) {
    return { ok: false, problem: "corrupted", error };
  }
  if (!ID_PHOTO_MIMES.includes(decoded.mimeType)) return { ok: false, problem: "unsupported" };
  try {
    const { data, info } = await open(decoded.buffer)
      .resize({ width: ID_QUALITY_RULES.analysisLongSide, height: ID_QUALITY_RULES.analysisLongSide, fit: "inside" })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const meta = await open(decoded.buffer).metadata();
    const swap = (meta.orientation ?? 1) >= 5;
    const original = { width: swap ? meta.height : meta.width, height: swap ? meta.width : meta.height };
    return {
      ok: true,
      buffer: decoded.buffer,
      mimeType: decoded.mimeType,
      grey: { width: info.width, height: info.height, data },
      original,
    };
  } catch {
    return { ok: false, problem: "corrupted" };
  }
};

/** A larger, contrast-stretched greyscale PNG, which Tesseract reads best. */
const ocrCopy = (buffer) =>
  open(buffer)
    .resize({ width: ID_OCR_RULES.readLongSide, height: ID_OCR_RULES.readLongSide, fit: "inside" })
    .greyscale()
    .normalize()
    .png()
    .toBuffer();

module.exports = { decodePhoto, ocrCopy };
