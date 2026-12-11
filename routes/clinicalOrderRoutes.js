"use strict";

// Prescriptions and lab requests. The role lists here are the first gate; the
// services then check the record's service, the status and draft ownership.
// The worklist is a POST so filters stay out of URLs and request logs.

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const controller = require("../controllers/clinicalOrderController");

const router = express.Router();

const READERS = [auth, roleCheck(["resident", "doctor", "midwife", "bhw", "admin"])];
const STAFF = [auth, roleCheck(["doctor", "midwife", "bhw", "admin"])];
const PRESCRIBERS = [auth, roleCheck(["doctor"])];
const LAB_ORDERING = [auth, roleCheck(["doctor", "midwife"])];
const LAB_PROGRESS = [auth, roleCheck(["doctor", "midwife", "bhw"])];

router.get("/medical-records/:id/orders", ...READERS, controller.getRecordOrders);

router.post("/prescriptions", ...PRESCRIBERS, controller.createPrescription);
router.patch("/prescriptions/:id", ...PRESCRIBERS, controller.updatePrescription);
router.delete("/prescriptions/:id", ...PRESCRIBERS, controller.discardPrescription);
router.post("/prescriptions/:id/issue", ...PRESCRIBERS, controller.issuePrescription);
router.post("/prescriptions/:id/discontinue", ...PRESCRIBERS, controller.discontinuePrescription);
router.post("/prescriptions/:id/complete", ...PRESCRIBERS, controller.completePrescription);

router.post("/lab-requests/search", ...STAFF, controller.searchLabRequests);
router.post("/lab-requests", ...LAB_ORDERING, controller.createLabRequest);
router.post("/lab-requests/:id/progress", ...LAB_PROGRESS, controller.recordLabProgress);
router.put("/lab-requests/:id/result", ...LAB_PROGRESS, controller.recordLabResult);
router.post("/lab-requests/:id/review", ...LAB_ORDERING, controller.reviewLabResult);
router.post("/lab-requests/:id/cancel", ...LAB_ORDERING, controller.cancelLabRequest);

module.exports = router;
