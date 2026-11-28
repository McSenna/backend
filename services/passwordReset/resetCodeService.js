"use strict";

const logger = require("../../utils/logger");
const User = require("../../models/User");
const PasswordReset = require("../../models/PasswordReset");
const { generateOTP } = require("../../utils/otpGenerator");
const { sendPasswordResetCodeEmail } = require("../mailer");
const { createSystemLog } = require("../systemLogService");
const { tooManyRequests } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { OTP_TTL_MINUTES, RESEND_COOLDOWN_SECONDS } = require("./resetPolicy");

const assertCooldownElapsed = (existing) => {
  if (!existing?.lastSentAt) return;

  const elapsed = (Date.now() - existing.lastSentAt.getTime()) / 1000;
  if (elapsed >= RESEND_COOLDOWN_SECONDS) return;

  throw tooManyRequests(
    `Please wait ${Math.ceil(RESEND_COOLDOWN_SECONDS - elapsed)} seconds before requesting another code.`,
    ERROR_CODES.OTP_COOLDOWN
  );
};

const issueResetCode = async (email, req, { requireDelivery = false } = {}) => {
  const user = await User.findOne({ email })
    .select("_id fullname email role verified status")
    .lean();
  if (!user) {
    // The response stays neutral, so this line is the only sign the request found
    // no account. The address is left out because it would reveal who is registered.
    logger.info("Password reset requested: no account matches the address", { route: "auth" });
    return;
  }

  assertCooldownElapsed(await PasswordReset.findOne({ email }));

  const otp = generateOTP();

  await PasswordReset.findOneAndDelete({ email });
  await PasswordReset.create({
    email,
    user: user._id,
    otp,
    otpExpires: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
    lastSentAt: new Date(),
  });

  try {
    const delivery = await sendPasswordResetCodeEmail(user.email, otp, user.fullname);
    // With email switched off the sender returns nothing rather than failing. The mock
    // provider is a local stand-in, where the code goes to the dev console on purpose.
    const usingDevMock = process.env.EMAIL_PROVIDER === "mock" && process.env.NODE_ENV !== "production";
    if (requireDelivery && !delivery && !usingDevMock) throw new Error("Email delivery is switched off");
  } catch (error) {
    // No code reached the user, so drop it rather than let it start the resend cooldown.
    await PasswordReset.deleteOne({ email });
    throw error;
  }

  void createSystemLog({
    req,
    action: "PASSWORD_RESET_REQUESTED",
    user: { _id: user._id, role: user.role },
    role: user.role,
    description: "A password reset code was requested",
    resource: "Auth",
    resourceId: String(user._id),
    metadata: { email: user.email },
  });
};

module.exports = { issueResetCode };
