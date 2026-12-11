"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const { setMySmsPreference } = require("../controllers/smsPreferenceController");
const { getMyProfile, updateMyProfile } = require("../controllers/profileController");

const router = express.Router();

router.get("/profile", auth, getMyProfile);
router.patch("/profile", auth, updateMyProfile);
router.put("/profile/sms-preference", auth, roleCheck(["resident"]), setMySmsPreference);

module.exports = router;
