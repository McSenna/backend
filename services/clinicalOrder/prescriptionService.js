"use strict";

// Writing prescriptions: start a draft or issue at once, edit and issue a
// draft, discontinue or complete an issued one, discard a draft. Each change
// checks the role, then the status, then writes only if the status is unchanged.

const Prescription = require("../../models/Prescription");
const { conflict } = require("../../utils/AppError");
const { assertMayPrescribe, assertMayEditDraft } = require("./orderAccess");
const { assertDraft, assertPrescriptionMove } = require("./statusRules");
const { readPrescription } = require("./prescriptionPayload");
const { readReason } = require("./payloadReader");
const { loadOrderRecord, orderLinkFrom, loadLiveOrder, historyEntry, updateIfStatus } = require("./orderRecord");
const { notifyRecordOwners } = require("./orderNotice");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");

const LABEL = "prescription";

/** The document a new prescription starts as; shared with completion, which issues at once. */
const newPrescription = ({ record, user, value, issue, now }) => ({
  ...orderLinkFrom(record),
  items: value.items,
  notes: value.notes,
  requestKey: value.requestKey ?? null,
  prescriber: user.userId,
  prescriberRole: normalizeRole(user),
  status: issue ? "issued" : "draft",
  issuedAt: issue ? now : null,
  statusHistory: [historyEntry(issue ? "issued" : "draft", user, now)],
});

// A retried submit returns the prescription the first one saved.
const findRetry = async (user, requestKey, recordId) => {
  if (!requestKey) return null;
  const existing = await Prescription.findOne({ prescriber: user.userId, requestKey }).lean();
  if (existing && String(existing.medicalRecord) !== String(recordId)) {
    throw conflict("This form was already used for another record. Close it and start again.");
  }
  return existing;
};

const createPrescription = async ({ user, recordId, body, issue }) => {
  const record = await loadOrderRecord(recordId);
  assertMayPrescribe(user, record.serviceType);
  const value = readPrescription(body);

  const retried = await findRetry(user, value.requestKey, record._id);
  if (retried) return { prescription: retried, record, created: false };

  try {
    const [created] = await Prescription.create([newPrescription({ record, user, value, issue, now: new Date() })]);
    if (issue) void notifyRecordOwners(record);
    return { prescription: created.toObject(), record, created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    return { prescription: await findRetry(user, value.requestKey, record._id), record, created: false };
  }
};

const updateDraft = async ({ user, id, body }) => {
  const { order } = await loadLiveOrder(Prescription, id, LABEL);
  assertMayEditDraft(user, order);
  assertDraft(order.status);
  const { items, notes } = readPrescription(body);
  return updateIfStatus(Prescription, order, "draft", { $set: { items, notes } }, LABEL);
};

const issuePrescription = async ({ user, id }) => {
  const { order, record } = await loadLiveOrder(Prescription, id, LABEL);
  assertMayEditDraft(user, order);
  assertPrescriptionMove(order.status, "issued");
  const now = new Date();
  const updated = await updateIfStatus(Prescription, order, "draft", {
    $set: { status: "issued", issuedAt: now },
    $push: { statusHistory: historyEntry("issued", user, now) },
  }, LABEL);
  void notifyRecordOwners(record);
  return updated;
};

// Discontinued needs a reason; completed does not. Any doctor running the service may end it.
const endPrescription = async ({ user, id, body, status }) => {
  const { order } = await loadLiveOrder(Prescription, id, LABEL);
  assertMayPrescribe(user, order.serviceType);
  assertPrescriptionMove(order.status, status);
  const reason = status === "discontinued" ? readReason(body, "the reason for stopping it") : "";
  const now = new Date();
  return updateIfStatus(Prescription, order, order.status, {
    $set: { status, endedAt: now, endedBy: user.userId, discontinueReason: reason },
    $push: { statusHistory: historyEntry(status, user, now) },
  }, LABEL);
};

const discardDraft = async ({ user, id }) => {
  const { order } = await loadLiveOrder(Prescription, id, LABEL);
  assertMayEditDraft(user, order);
  assertDraft(order.status);
  const removed = await Prescription.findOneAndDelete({ _id: order._id, status: "draft" }).lean();
  if (!removed) throw conflict("This prescription was just issued, so it cannot be discarded. Reload to see it.");
  return removed;
};

module.exports = { newPrescription, createPrescription, updateDraft, issuePrescription, endPrescription, discardDraft };
