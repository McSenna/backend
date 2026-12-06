const express = require("express");
const router = express.Router();
const auth = require("../middleware/authMiddleware");
const {
  otpSendRateLimiter,
  otpVerifyRateLimiter,
  loginRateLimiter,
  changePasswordRateLimiter,
  idPhotoRateLimiter,
  idCompareRateLimiter,
} = require("../middleware/rateLimiter");
const {
  register,
  sendOtp,
  verifyOtp,
  login,
  logout,
  listSessions,
  changePassword,
} = require("../controllers/authController");
const {
  sendEmailVerificationCode,
  verifyEmailVerificationCode,
} = require("../controllers/auth/emailVerificationController");
const { checkIdPhoto, compareIdDetails } = require("../controllers/auth/idCheckController");
const {
  forgotPassword,
  verifyResetCode,
  resetPassword,
} = require("../controllers/passwordResetController");

router.post("/register", otpSendRateLimiter, register);
router.post("/send-otp", otpSendRateLimiter, sendOtp);
router.post("/resend-otp", otpSendRateLimiter, sendOtp); 
router.post("/verify-otp", otpVerifyRateLimiter, verifyOtp);

router.post("/id-check/photo", idPhotoRateLimiter, checkIdPhoto);
router.post("/id-check/compare", idCompareRateLimiter, compareIdDetails);

router.post("/email-verification/send", otpSendRateLimiter, sendEmailVerificationCode);
router.post("/email-verification/resend", otpSendRateLimiter, sendEmailVerificationCode);
router.post("/email-verification/verify", otpVerifyRateLimiter, verifyEmailVerificationCode);

router.post("/login", loginRateLimiter, login);
router.get("/session/access", auth, (_req, res) => { res.set("Cache-Control", "no-store"); res.json({ success: true }); });

router.post("/forgot-password", otpSendRateLimiter, forgotPassword);
router.post("/resend-reset-code", otpSendRateLimiter, forgotPassword);
router.post("/verify-reset-code", otpVerifyRateLimiter, verifyResetCode);
router.post("/reset-password", otpVerifyRateLimiter, resetPassword);
router.post("/logout", auth.accountOnly, logout);
router.get("/sessions", auth.accountOnly, listSessions);
router.post("/change-password", auth, changePasswordRateLimiter, changePassword);

module.exports = router;