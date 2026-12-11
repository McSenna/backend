"use strict";

// A clinician's request for a laboratory test, usually done by an outside
// laboratory. MaslogCare tracks the request, the result staff type in from the
// lab's report, and the clinician's review; it does not run the lab's work.

const mongoose = require("mongoose");
const { LIMITS, LAB_STATUSES } = require("../config/clinicalOrders");
const { orderLinkFields, statusHistorySchema, textField, STAFF_ROLES } = require("./clinicalOrder/orderLinkFields");

const { ObjectId } = mongoose.Schema.Types;

const ResultValueSchema = new mongoose.Schema(
  {
    name: textField(LIMITS.resultName, { required: true }),
    // Text, as labs report values like "Positive" or "<5".
    value: textField(LIMITS.resultValue, { required: true }),
    unit: textField(LIMITS.resultUnit),
    referenceRange: textField(LIMITS.referenceRange),
  },
  { _id: false }
);

const LabResultSchema = new mongoose.Schema(
  {
    summary: textField(LIMITS.resultSummary),
    values: {
      type: [ResultValueSchema],
      default: () => [],
      validate: {
        validator: (values) => values.length <= LIMITS.resultValues,
        message: `A result holds at most ${LIMITS.resultValues} values.`,
      },
    },
    resultDate: { type: Date, required: true },
    recordedBy: { type: ObjectId, ref: "User", required: true },
    recordedByRole: { type: String, enum: STAFF_ROLES, required: true },
    recordedAt: { type: Date, required: true },
  },
  { _id: false }
);

const LabRequestSchema = new mongoose.Schema(
  {
    ...orderLinkFields,

    testName: textField(LIMITS.testName, { required: true }),
    instructions: textField(LIMITS.labInstructions),
    performingLab: textField(LIMITS.performingLab),

    status: { type: String, enum: LAB_STATUSES, default: "ordered", index: true },
    requestedBy: { type: ObjectId, ref: "User", required: true, index: true },
    requestedByRole: { type: String, enum: STAFF_ROLES, required: true },

    result: { type: LabResultSchema, default: null },

    reviewedBy: { type: ObjectId, ref: "User", default: null },
    reviewedAt: { type: Date, default: null },
    // Care team only, never sent to the resident.
    reviewNote: textField(LIMITS.reviewNote),

    cancelledBy: { type: ObjectId, ref: "User", default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: textField(LIMITS.reason),

    statusHistory: { type: [statusHistorySchema(LAB_STATUSES)], default: () => [] },
  },
  { timestamps: true }
);

LabRequestSchema.index({ medicalRecord: 1, createdAt: 1 });
// The staff worklist: open requests by service, oldest first.
LabRequestSchema.index({ status: 1, serviceType: 1, createdAt: 1 });
LabRequestSchema.index({ resident: 1, createdAt: -1 });
LabRequestSchema.index({ masterResidentId: 1, createdAt: -1 });
LabRequestSchema.index(
  { requestedBy: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { requestKey: { $type: "string" } } }
);

module.exports = mongoose.model("LabRequest", LabRequestSchema, "labrequests");
