"use strict";

// Audit entries for prescriptions and lab requests: who, when, which order and
// its status. Never the medicine, the test, the result or any reason typed in.

const { createSystemLog } = require("../systemLogService");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");

const DESCRIPTIONS = Object.freeze({
  PRESCRIPTION_CREATED: "Prescription draft started",
  PRESCRIPTION_UPDATED: "Prescription draft changed",
  PRESCRIPTION_ISSUED: "Prescription issued",
  PRESCRIPTION_DISCONTINUED: "Prescription discontinued",
  PRESCRIPTION_COMPLETED: "Prescription marked completed",
  PRESCRIPTION_DRAFT_DISCARDED: "Prescription draft discarded",
  LAB_REQUEST_CREATED: "Lab test requested",
  LAB_REQUEST_PROGRESSED: "Lab request progress updated",
  LAB_RESULT_RECORDED: "Lab result recorded",
  LAB_RESULT_REVIEWED: "Lab result reviewed",
  LAB_REQUEST_CANCELLED: "Lab request cancelled",
});

const logOrderAction = (req, action, order, extra = {}) => {
  const role = normalizeRole(req.user);
  const isPrescription = action.startsWith("PRESCRIPTION_");
  void createSystemLog({
    req,
    action,
    user: { _id: req.user.userId, role },
    role,
    description: DESCRIPTIONS[action],
    resource: isPrescription ? "Prescription" : "LabRequest",
    resourceId: String(order._id),
    metadata: {
      serviceType: order.serviceType,
      medicalRecordId: String(order.medicalRecord),
      status: order.status,
      ...extra,
    },
  });
};

/** Orders saved with a completed visit: prescriptions there are issued at once. */
const logCompletionOrders = (req, { prescriptions = [], labRequests = [] }) => {
  for (const prescription of prescriptions) logOrderAction(req, "PRESCRIPTION_ISSUED", prescription, { withCompletion: true });
  for (const labRequest of labRequests) logOrderAction(req, "LAB_REQUEST_CREATED", labRequest, { withCompletion: true });
};

module.exports = { logOrderAction, logCompletionOrders };
