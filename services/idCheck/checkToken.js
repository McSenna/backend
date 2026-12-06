"use strict";

// Seals a photo's check result (quality, and for the front what OCR read) so the
// app can hand it back at compare and register time without the server storing
// anything before an account exists. AES-256-GCM: the app cannot read or change
// it, and it is bound to the exact photo by its SHA-256.

const crypto = require("crypto");
const { tokenKey } = require("./idCheckKeys");
const { ID_CHECK_TOKEN_TTL_MS } = require("../../config/idCheck");

const VERSION = "v1";

const photoHash = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

const seal = (payload, now = Date.now()) => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", tokenKey(), iv);
  const body = Buffer.from(JSON.stringify({ ...payload, exp: now + ID_CHECK_TOKEN_TTL_MS }), "utf8");
  const sealed = Buffer.concat([cipher.update(body), cipher.final()]);
  return [VERSION, iv.toString("base64url"), sealed.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
};

/** The payload, or null for a token that is forged, changed, expired or malformed. */
const open = (token, now = Date.now()) => {
  if (typeof token !== "string" || token.length > 64_000) return null;
  const [version, iv, sealed, tag] = token.split(".");
  if (version !== VERSION || !iv || !sealed || !tag) return null;
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", tokenKey(), Buffer.from(iv, "base64url"));
    decipher.setAuthTag(Buffer.from(tag, "base64url"));
    const body = Buffer.concat([decipher.update(Buffer.from(sealed, "base64url")), decipher.final()]);
    const payload = JSON.parse(body.toString("utf8"));
    return typeof payload.exp === "number" && payload.exp > now ? payload : null;
  } catch {
    return null;
  }
};

module.exports = { seal, open, photoHash };
