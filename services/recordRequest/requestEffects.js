"use strict";

// What a request change does besides the change itself: a system log entry for
// the audit view and, for the resident, an inbox notice. Neither carries the
// purpose, messages, record contents or email address (CLAUDE.md §9), and both
// are best effort: the change is already saved and its event is on the request.

const Notification = require("../../models/Notification");
const { createSystemLog } = require("../systemLogService");
const logger = require("../../utils/logger");

const DESCRIPTIONS = Object.freeze({
  RECORD_REQUEST_SUBMITTED: "Medical records request submitted",
  RECORD_REQUEST_RESUBMITTED: "Medical records request answered and resubmitted",
  RECORD_REQUEST_CANCELLED: "Medical records request cancelled",
  RECORD_REQUEST_VIEWED: "Medical records request opened by staff",
  RECORD_REQUEST_REVIEW_STARTED: "Medical records request review started",
  RECORD_REQUEST_APPROVED: "Medical records request approved",
  RECORD_REQUEST_DENIED: "Medical records request denied",
  RECORD_REQUEST_INFO_REQUESTED: "More information requested on a medical records request",
  RECORD_REQUEST_APPROVAL_REVOKED: "Medical records request approval revoked",
  RECORD_REQUEST_EXPIRED: "Medical records request expired",
  RECORD_REQUEST_PREPARED: "Medical records copy prepared",
  RECORD_REQUEST_DELIVERED: "Medical records copy accepted by the email service",
  RECORD_REQUEST_DELIVERY_FAILED: "Medical records copy not sent",
  RECORD_REQUEST_DELIVERY_UNCERTAIN: "Medical records email outcome unknown",
  RECORD_REQUEST_EMAIL_VERIFIED: "Account email verified",
});

const logRequestAction = ({ req = null, action, request = null, actor = null, success = true, code = null }) => {
  const user = actor ?? (req?.user ? { _id: req.user.userId, role: req.user.role } : { _id: null, role: "system" });
  void createSystemLog({
    req,
    action,
    user,
    role: user.role,
    description: DESCRIPTIONS[action],
    resource: request ? "RecordRequest" : "",
    resourceId: request ? String(request._id) : "",
    success,
    metadata: {
      ...(request ? { status: request.status, revision: request.revision } : {}),
      ...(code ? { code } : {}),
    },
  });
};

const NOTICE_TYPE = "record_request_update";

const notifyResident = async (request) => {
  try {
    await Notification.create({
      recipient: request.resident,
      type: NOTICE_TYPE,
      title: "Records request update",
      body: "There is an update on your records request. Open Records to see it.",
      tone: "info",
    });
  } catch (error) {
    logger.error("Failed to queue a records request notice", { errorName: error?.name });
  }
};

module.exports = { logRequestAction, notifyResident, NOTICE_TYPE };
