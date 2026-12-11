"use strict";

// Loading an order together with the medical record it hangs off. The record
// decides access, and a deleted record hides its orders: MedicalRecord's find
// hooks already skip deleted records, so a missing record reads as not found.

const MedicalRecord = require("../../models/MedicalRecord");
const { assertValidObjectId } = require("../../utils/objectId");
const { notFound, conflict } = require("../../utils/AppError");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");

// Everything ownership (residentRecordQuery.ownsRecord) and the links need.
const RECORD_FIELDS = "resident appointment masterResidentId serviceType source immunizationBabyId deletedImmunizationBabyId completedAt";

const RECORD_MISSING = "This medical record is not available. It may have been removed.";

const loadOrderRecord = async (recordId) => {
  const id = assertValidObjectId(recordId, "medical record");
  const record = await MedicalRecord.findById(id).select(RECORD_FIELDS).lean();
  if (!record) throw notFound(RECORD_MISSING);
  return record;
};

/** The fields an order copies from its record when it is made. */
const orderLinkFrom = (record) => ({
  medicalRecord: record._id,
  appointment: record.appointment ?? null,
  resident: record.resident ?? null,
  masterResidentId: record.masterResidentId ?? null,
  serviceType: record.serviceType,
});

/** An order and its live record, or not found when either is gone. */
const loadLiveOrder = async (Model, orderId, label) => {
  const id = assertValidObjectId(orderId, label);
  const order = await Model.findById(id).lean();
  if (!order) throw notFound(`This ${label} is not available. It may have been removed.`);
  const record = await MedicalRecord.findById(order.medicalRecord).select(RECORD_FIELDS).lean();
  if (!record) throw notFound(RECORD_MISSING);
  return { order, record };
};

const historyEntry = (status, user, at) => ({
  status,
  at,
  by: user.userId,
  byRole: normalizeRole(user),
});

/**
 * Applies a change only if the order is still in the status the user saw, so
 * two people acting at once cannot both succeed. The loser gets a conflict.
 */
const updateIfStatus = async (Model, order, expectedStatus, update, label, extraFilter = {}) => {
  const statuses = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
  const updated = await Model.findOneAndUpdate(
    { ...extraFilter, _id: order._id, status: { $in: statuses } },
    update,
    { returnDocument: "after", runValidators: true }
  ).lean();
  if (!updated) throw conflict(`Someone else just changed this ${label}. Reload to see its current status.`);
  return updated;
};

module.exports = { RECORD_FIELDS, loadOrderRecord, orderLinkFrom, loadLiveOrder, historyEntry, updateIfStatus };
