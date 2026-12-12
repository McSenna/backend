"use strict";

// Whether a signed-in account has proved it reads its email, and the 6-digit
// code that proves it. Records are only ever emailed to an address that passes
// isEmailVerified, so a request can never be pointed at another inbox.

const crypto = require("crypto");
const User = require("../../models/User");
const AccountEmailCode = require("../../models/AccountEmailCode");
const { generateOTP } = require("../../utils/otpGenerator");
const { badRequest, tooManyRequests, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

// The code email (senders/otp.js) tells the reader five minutes.
const CODE_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const normalizeEmail = (email) => String(email || "").trim().toLowerCase();

const emailVerifiedStamp = (email, at = new Date()) => ({
  emailVerifiedAt: at,
  emailVerifiedAddress: normalizeEmail(email),
});

const isEmailVerified = (account) =>
  Boolean(account?.emailVerifiedAt) &&
  Boolean(account?.email) &&
  normalizeEmail(account.emailVerifiedAddress) === normalizeEmail(account.email);

const hashCode = (userId, code) =>
  crypto.createHash("sha256").update(`${String(userId)}:${String(code)}`).digest("hex");

const sameHash = (left, right) => {
  const a = Buffer.from(String(left), "hex");
  const b = Buffer.from(String(right), "hex");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

const loadAccount = async (userId) => {
  const account = await User.findById(userId).select("email fullname emailVerifiedAt emailVerifiedAddress").lean();
  if (!account) throw notFound("Your account could not be found. Please sign in again.");
  return account;
};

const emailStatusOf = (account) => ({ email: account.email, verified: isEmailVerified(account) });

const readEmailStatus = async (userId) => emailStatusOf(await loadAccount(userId));

/** Sends a code to the account's own email. Returns whether the email service really sent it. */
const sendAccountEmailCode = async (userId, { sendCode = require("../mailer").sendOTPEmail } = {}) => {
  const account = await loadAccount(userId);
  if (isEmailVerified(account)) return { ...emailStatusOf(account), sent: false };

  const existing = await AccountEmailCode.findOne({ user: userId }).lean();
  if (existing && Date.now() - new Date(existing.sentAt).getTime() < RESEND_COOLDOWN_MS) {
    throw tooManyRequests("A code was sent less than a minute ago. Wait a moment, then ask for a new one.");
  }

  const code = generateOTP();
  const now = new Date();
  await AccountEmailCode.findOneAndUpdate(
    { user: userId },
    {
      $set: {
        email: normalizeEmail(account.email),
        codeHash: hashCode(userId, code),
        attempts: 0,
        sentAt: now,
        expiresAt: new Date(now.getTime() + CODE_TTL_MS),
      },
    },
    { upsert: true }
  );

  try {
    const result = await sendCode(account.email, code, account.fullname || "Resident");
    return { ...emailStatusOf(account), sent: !result?.mock };
  } catch (error) {
    // A code nobody received must not block a new one for a minute.
    await AccountEmailCode.deleteOne({ user: userId });
    throw error;
  }
};

const confirmAccountEmailCode = async (userId, rawCode) => {
  const code = String(rawCode ?? "").trim();
  if (!/^\d{6}$/.test(code)) {
    throw badRequest("Enter the 6-digit code from the email.", ERROR_CODES.INVALID_FORMAT);
  }

  const account = await loadAccount(userId);
  const pending = await AccountEmailCode.findOne({ user: userId });
  const usable = pending && pending.expiresAt > new Date() && pending.email === normalizeEmail(account.email);
  if (!usable) {
    throw badRequest("That code has expired. Ask for a new code.", ERROR_CODES.OTP_EXPIRED);
  }
  if (pending.attempts >= MAX_ATTEMPTS) {
    await AccountEmailCode.deleteOne({ _id: pending._id });
    throw tooManyRequests("Too many wrong codes. Ask for a new code.");
  }
  if (!sameHash(pending.codeHash, hashCode(userId, code))) {
    pending.attempts += 1;
    await pending.save();
    const left = MAX_ATTEMPTS - pending.attempts;
    throw badRequest(
      left > 0 ? `That code is not right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code is not right. Ask for a new code.",
      ERROR_CODES.OTP_INVALID
    );
  }

  await User.updateOne({ _id: userId, email: account.email }, { $set: emailVerifiedStamp(account.email) });
  await AccountEmailCode.deleteOne({ _id: pending._id });
  return readEmailStatus(userId);
};

module.exports = {
  emailVerifiedStamp,
  isEmailVerified,
  readEmailStatus,
  sendAccountEmailCode,
  confirmAccountEmailCode,
  normalizeEmail,
};
