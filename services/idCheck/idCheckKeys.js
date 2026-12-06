"use strict";

// Keys for the ID check, derived from one secret: ID_VERIFICATION_SECRET, or
// JWT_SECRET when that is not set (so a deploy without it still works). Each use
// gets its own derived key, so one can never stand in for another.

const crypto = require("crypto");
const logger = require("../../utils/logger");

let fallback = null;
let warned = false;

const baseSecret = () => {
  const own = String(process.env.ID_VERIFICATION_SECRET || "");
  if (own) return own;
  if (!warned) {
    warned = true;
    logger.warn("ID_VERIFICATION_SECRET is not set; ID check keys are derived from JWT_SECRET.");
  }
  const jwt = String(process.env.JWT_SECRET || "");
  if (jwt) return jwt;
  // Development only: env.js refuses to start production without JWT_SECRET.
  fallback = fallback ?? crypto.randomBytes(32).toString("hex");
  return fallback;
};

const derive = (purpose) => crypto.createHmac("sha256", baseSecret()).update(`maslogcare:${purpose}:v1`).digest();

/** Key that seals photo check results handed to the app. */
const tokenKey = () => derive("id-check-token");

/** Key for the ID number hash stored with a registration. */
const idNumberKey = () => derive("id-number-hash");

module.exports = { tokenKey, idNumberKey };
