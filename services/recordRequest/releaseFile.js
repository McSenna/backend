"use strict";

// Stores the prepared PDF encrypted (AES-256-GCM, key derived from
// RECORD_RELEASE_SECRET, the request id bound in as associated data) and
// destroys it once it is no longer needed. Without a long enough secret nothing
// is stored: preparation fails and staff see why.

const crypto = require("crypto");
const RecordReleaseFile = require("../../models/RecordReleaseFile");
const { releaseSecret } = require("../../config/recordRequests");

const MIN_SECRET_LENGTH = 32;

class ReleaseConfigError extends Error {
  constructor() {
    super("RECORD_RELEASE_SECRET is missing or shorter than 32 characters");
    this.name = "ReleaseConfigError";
    this.code = "RELEASE_SECRET_MISSING";
  }
}

const hasReleaseSecret = () => releaseSecret().length >= MIN_SECRET_LENGTH;

const keyOf = () => {
  if (!hasReleaseSecret()) throw new ReleaseConfigError();
  return Buffer.from(crypto.hkdfSync("sha256", releaseSecret(), "maslogcare", "record-release-v1", 32));
};

const storeReleaseFile = async ({ requestId, pdf, recordCount, expiresAt }) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyOf(), iv);
  cipher.setAAD(Buffer.from(String(requestId)));
  const ciphertext = Buffer.concat([cipher.update(pdf), cipher.final()]);
  await RecordReleaseFile.findOneAndUpdate(
    { request: requestId },
    { $set: { iv, authTag: cipher.getAuthTag(), ciphertext, byteLength: pdf.length, recordCount, expiresAt } },
    { upsert: true }
  );
};

/** The decrypted PDF, or null when there is none (or it was tampered with). */
const readReleaseFile = async (requestId) => {
  const file = await RecordReleaseFile.findOne({ request: requestId }).lean();
  if (!file) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", keyOf(), Buffer.from(file.iv.buffer ?? file.iv));
    decipher.setAAD(Buffer.from(String(requestId)));
    decipher.setAuthTag(Buffer.from(file.authTag.buffer ?? file.authTag));
    const ciphertext = Buffer.from(file.ciphertext.buffer ?? file.ciphertext);
    return { pdf: Buffer.concat([decipher.update(ciphertext), decipher.final()]), recordCount: file.recordCount };
  } catch (error) {
    if (error instanceof ReleaseConfigError) throw error;
    return null;
  }
};

const destroyReleaseFile = (requestId) => RecordReleaseFile.deleteOne({ request: requestId });

module.exports = { storeReleaseFile, readReleaseFile, destroyReleaseFile, hasReleaseSecret, ReleaseConfigError };
