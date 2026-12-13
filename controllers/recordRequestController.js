"use strict";

// HTTP layer for medical records requests. Services check ownership, role,
// status and input; this file logs each change, tells the resident, starts
// delivery after an approval and returns the right view. Responses are never
// cached: they carry health information.

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { PURPOSES, LIMITS, RELEASABLE_STATUSES, DELIVERY_STATES: D } = require("../config/recordRequests");
const residents = require("../services/recordRequest/residentRequestService");
const review = require("../services/recordRequest/reviewService");
const { readEmailStatus, sendAccountEmailCode, confirmAccountEmailCode } = require("../services/recordRequest/accountEmail");
const { forResident, forReviewer, queueRow } = require("../services/recordRequest/requestView");
const { deliverRequest, deliverLater } = require("../services/recordRequest/deliveryService");
const { runMaintenance } = require("../services/recordRequest/maintenance");
const { logRequestAction, notifyResident } = require("../services/recordRequest/requestEffects");
const { SERVICE_KEYS } = require("../services/recordRequest/recordSelection");
const { getCategory } = require("../config/consultationCategories");
const RecordRequest = require("../models/RecordRequest");

const noStore = (res) => res.set("Cache-Control", "no-store");
const residentId = (req) => req.user.userId;

const sendResident = (res, request, message, status = HTTP_STATUS.OK) =>
  noStore(res).status(status).json({ success: true, message, request: forResident(request) });

const sendReviewer = async (res, request, message) => {
  const context = await review.readDetailContext(request);
  return noStore(res).json({ success: true, message, request: forReviewer(request, context) });
};

// ---- Resident ----

exports.getOverview = asyncHandler(async (req, res) => {
  await runMaintenance();
  const [email, requests] = await Promise.all([readEmailStatus(residentId(req)), residents.listRequests(residentId(req))]);
  noStore(res).json({
    success: true,
    email,
    options: {
      purposes: PURPOSES,
      services: SERVICE_KEYS.map((key) => ({ value: key, label: getCategory(key)?.label ?? key })),
      limits: { purposeDetailsMax: LIMITS.purposeDetailsMax, messageMax: LIMITS.messageMax, earliestYear: LIMITS.earliestYear },
    },
    requests: requests.map(forResident),
  });
});

exports.sendEmailCode = asyncHandler(async (req, res) => {
  const result = await sendAccountEmailCode(residentId(req));
  const message = result.verified
    ? "Your email is already verified."
    : result.sent
      ? "We sent a 6-digit code to your email."
      : "Email is in test mode on this server, so no code was sent. Contact the health center.";
  noStore(res).json({ success: true, message, email: { email: result.email, verified: result.verified }, sent: result.sent });
});

exports.confirmEmailCode = asyncHandler(async (req, res) => {
  const email = await confirmAccountEmailCode(residentId(req), req.body?.code);
  logRequestAction({ req, action: "RECORD_REQUEST_EMAIL_VERIFIED" });
  // An approved request that stopped only because the email was unverified can go now.
  const waiting = await RecordRequest.find({
    resident: residentId(req),
    status: { $in: RELEASABLE_STATUSES },
    "delivery.state": D.FAILED,
    "delivery.failureCode": "EMAIL_NOT_VERIFIED",
  }).select("_id").lean();
  for (const request of waiting) deliverLater(request._id);
  noStore(res).json({ success: true, message: "Your email is verified.", email });
});

exports.submit = asyncHandler(async (req, res) => {
  const { request, created } = await residents.submitRequest(residentId(req), req.body);
  if (created) {
    logRequestAction({ req, action: "RECORD_REQUEST_SUBMITTED", request });
  }
  return sendResident(res, request, created ? "Request sent." : "This request was already sent.", created ? HTTP_STATUS.CREATED : HTTP_STATUS.OK);
});

exports.getOwn = asyncHandler(async (req, res) => {
  await runMaintenance();
  const request = await residents.ownRequest(residentId(req), req.params.id);
  return sendResident(res, request);
});

exports.reply = asyncHandler(async (req, res) => {
  const request = await residents.replyToRequest(residentId(req), req.params.id, req.body);
  logRequestAction({ req, action: "RECORD_REQUEST_RESUBMITTED", request });
  return sendResident(res, request, "Answer sent. The health center will review your request again.");
});

exports.cancel = asyncHandler(async (req, res) => {
  const request = await residents.cancelRequest(residentId(req), req.params.id);
  logRequestAction({ req, action: "RECORD_REQUEST_CANCELLED", request });
  return sendResident(res, request, "Request cancelled.");
});

// ---- Reviewer ----

exports.queue = asyncHandler(async (req, res) => {
  await runMaintenance();
  const { view, requests, names } = await review.listQueue(req.user, req.body);
  noStore(res).json({ success: true, view, requests: requests.map((request) => queueRow(request, names.get(String(request.resident)) ?? "")) });
});

exports.detail = asyncHandler(async (req, res) => {
  await runMaintenance();
  const request = await review.loadRequest(req.user, req.params.id);
  logRequestAction({ req, action: "RECORD_REQUEST_VIEWED", request });
  return sendReviewer(res, request);
});

const decision = (run, action, message, after) =>
  asyncHandler(async (req, res) => {
    const request = await run(req.user, req.params.id, req.body);
    logRequestAction({ req, action, request });
    after?.(request, req);
    return sendReviewer(res, request, message);
  });

exports.startReview = decision(review.startReview, "RECORD_REQUEST_REVIEW_STARTED", "Review started.", (request) => void notifyResident(request));
exports.approve = decision(review.approveRequest, "RECORD_REQUEST_APPROVED", "Approved. The PDF will be prepared and emailed to the resident.", (request, req) => {
  void notifyResident(request);
  deliverLater(request._id, { actor: review.actorOf(req.user) });
});
exports.deny = decision(review.denyRequest, "RECORD_REQUEST_DENIED", "Request denied. The resident can see your reason.", (request) => void notifyResident(request));
exports.requestInfo = decision(review.requestInfo, "RECORD_REQUEST_INFO_REQUESTED", "Question sent to the resident.", (request) => void notifyResident(request));
exports.revoke = decision(review.revokeApproval, "RECORD_REQUEST_APPROVAL_REVOKED", "Approval revoked. Nothing will be sent.", (request) => void notifyResident(request));

exports.retryDelivery = asyncHandler(async (req, res) => {
  const request = await review.assertRetryable(req.user, req.params.id, req.body);
  const result = await deliverRequest(request._id, {
    actor: review.actorOf(req.user),
    acknowledgeUncertain: req.body?.acknowledgeUncertain === true,
  });
  const messages = {
    sent: "The email service accepted the email.",
    failed: "The email was not sent. See the reason below.",
    uncertain: "The email service did not answer. It may or may not have accepted the email.",
    not_claimed: "Delivery is already running or finished. Reload to see the latest status.",
  };
  const fresh = await RecordRequest.findById(request._id);
  return sendReviewer(res, fresh, messages[result.outcome]);
});
