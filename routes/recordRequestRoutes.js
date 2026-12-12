"use strict";

// Medical records requests. Residents reach only their own requests; doctors and
// midwives review them. BHW and admin accounts have no route here (kape,
// 2026-12-12). The role lists are the first gate: the services check ownership,
// status and revision again. The queue is a POST so its filter stays out of URLs.

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const controller = require("../controllers/recordRequestController");

const router = express.Router();

const RESIDENT = [auth, roleCheck(["resident"])];
const REVIEWER = [auth, roleCheck(["doctor", "midwife"])];

router.get("/record-requests/mine", ...RESIDENT, controller.getOverview);
router.post("/record-requests/email-code", ...RESIDENT, controller.sendEmailCode);
router.post("/record-requests/email-code/verify", ...RESIDENT, controller.confirmEmailCode);
router.post("/record-requests", ...RESIDENT, controller.submit);
router.get("/record-requests/mine/:id", ...RESIDENT, controller.getOwn);
router.post("/record-requests/mine/:id/reply", ...RESIDENT, controller.reply);
router.post("/record-requests/mine/:id/cancel", ...RESIDENT, controller.cancel);

router.post("/record-requests/review/queue", ...REVIEWER, controller.queue);
router.get("/record-requests/review/:id", ...REVIEWER, controller.detail);
router.post("/record-requests/review/:id/start", ...REVIEWER, controller.startReview);
router.post("/record-requests/review/:id/approve", ...REVIEWER, controller.approve);
router.post("/record-requests/review/:id/deny", ...REVIEWER, controller.deny);
router.post("/record-requests/review/:id/request-info", ...REVIEWER, controller.requestInfo);
router.post("/record-requests/review/:id/revoke", ...REVIEWER, controller.revoke);
router.post("/record-requests/review/:id/retry-delivery", ...REVIEWER, controller.retryDelivery);

module.exports = router;
