"use strict";

// Writing lab requests: a clinician requests, staff record progress and the
// outside lab's result, a clinician reviews or cancels. Each change checks the
// role, then the status, then writes only if the status is unchanged.

const LabRequest = require("../../models/LabRequest");
const { conflict } = require("../../utils/AppError");
const { assertMayOrderLab, assertMayUpdateLabProgress } = require("./orderAccess");
const { assertLabMove, assertResultEditable } = require("./statusRules");
const { readLabRequest, readProgressStep, readLabResult, readReviewNote } = require("./labRequestPayload");
const { readReason } = require("./payloadReader");
const { loadOrderRecord, orderLinkFrom, loadLiveOrder, historyEntry, updateIfStatus } = require("./orderRecord");
const { notifyRecordOwners } = require("./orderNotice");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");

const LABEL = "lab request";
const RESULT_CHANGED = "The result was changed after you opened it. Reload and review the new result.";

/** The document a new request starts as; shared with completion. */
const newLabRequest = ({ record, user, value, now }) => ({
  ...orderLinkFrom(record),
  testName: value.testName,
  instructions: value.instructions,
  performingLab: value.performingLab,
  requestKey: value.requestKey ?? null,
  requestedBy: user.userId,
  requestedByRole: normalizeRole(user),
  status: "ordered",
  statusHistory: [historyEntry("ordered", user, now)],
});

const findRetry = async (user, requestKey, recordId) => {
  if (!requestKey) return null;
  const existing = await LabRequest.findOne({ requestedBy: user.userId, requestKey }).lean();
  if (existing && String(existing.medicalRecord) !== String(recordId)) {
    throw conflict("This form was already used for another record. Close it and start again.");
  }
  return existing;
};

const createLabRequest = async ({ user, recordId, body }) => {
  const record = await loadOrderRecord(recordId);
  assertMayOrderLab(user, record.serviceType);
  const value = readLabRequest(body);

  const retried = await findRetry(user, value.requestKey, record._id);
  if (retried) return { labRequest: retried, created: false };
  try {
    const [created] = await LabRequest.create([newLabRequest({ record, user, value, now: new Date() })]);
    return { labRequest: created.toObject(), created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return { labRequest: await findRetry(user, value.requestKey, record._id), created: false };
  }
};

const recordProgress = async ({ user, id, body }) => {
  const { order } = await loadLiveOrder(LabRequest, id, LABEL);
  assertMayUpdateLabProgress(user, order.serviceType);
  const status = readProgressStep(body);
  assertLabMove(order.status, status);
  const now = new Date();
  return updateIfStatus(LabRequest, order, order.status, {
    $set: { status },
    $push: { statusHistory: historyEntry(status, user, now) },
  }, LABEL);
};

// Recording again before review corrects the result; the status moves to
// result_available the first time only.
const recordResult = async ({ user, id, body }) => {
  const { order } = await loadLiveOrder(LabRequest, id, LABEL);
  assertMayUpdateLabProgress(user, order.serviceType);
  assertResultEditable(order.status);
  const now = new Date();
  const { summary, values, resultDate, performingLab } = readLabResult(body, { now });
  const result = { summary, values, resultDate, recordedBy: user.userId, recordedByRole: normalizeRole(user), recordedAt: now };
  const update = { $set: { result, status: "result_available", ...(performingLab ? { performingLab } : {}) } };
  if (order.status !== "result_available") update.$push = { statusHistory: historyEntry("result_available", user, now) };
  return updateIfStatus(LabRequest, order, order.status, update, LABEL);
};

const reviewResult = async ({ user, id, body }) => {
  const { order, record } = await loadLiveOrder(LabRequest, id, LABEL);
  assertMayOrderLab(user, order.serviceType);
  assertLabMove(order.status, "reviewed");
  const { reviewNote, resultRecordedAt } = readReviewNote(body);
  // The clinician reviews the result they saw: a correction saved after they
  // opened it makes this a conflict, and they review the new values.
  if (resultRecordedAt.getTime() !== new Date(order.result?.recordedAt).getTime()) throw conflict(RESULT_CHANGED);
  const now = new Date();
  const updated = await updateIfStatus(LabRequest, order, "result_available", {
    $set: { status: "reviewed", reviewedBy: user.userId, reviewedAt: now, reviewNote },
    $push: { statusHistory: historyEntry("reviewed", user, now) },
  }, LABEL, { "result.recordedAt": resultRecordedAt });
  void notifyRecordOwners(record);
  return updated;
};

const cancelLabRequest = async ({ user, id, body }) => {
  const { order } = await loadLiveOrder(LabRequest, id, LABEL);
  assertMayOrderLab(user, order.serviceType);
  assertLabMove(order.status, "cancelled");
  const cancelReason = readReason(body, "the reason for cancelling");
  const now = new Date();
  return updateIfStatus(LabRequest, order, order.status, {
    $set: { status: "cancelled", cancelledBy: user.userId, cancelledAt: now, cancelReason },
    $push: { statusHistory: historyEntry("cancelled", user, now) },
  }, LABEL);
};

module.exports = { newLabRequest, createLabRequest, recordProgress, recordResult, reviewResult, cancelLabRequest };
