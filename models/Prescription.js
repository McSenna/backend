"use strict";

// A clinician's prescription for one visit. It records what was prescribed,
// never that it was dispensed: medicine handed out at the health center is
// MedicalRecord.itemsGiven. Drafts belong to the prescriber alone; an issued
// prescription is fixed and only changes status.

const mongoose = require("mongoose");
const { LIMITS, MEDICATION_ROUTES, PRESCRIPTION_STATUSES } = require("../config/clinicalOrders");
const { orderLinkFields, statusHistorySchema, textField, STAFF_ROLES } = require("./clinicalOrder/orderLinkFields");

const { ObjectId } = mongoose.Schema.Types;

const PrescriptionItemSchema = new mongoose.Schema(
  {
    genericName: textField(LIMITS.genericName, { required: true }),
    brandName: textField(LIMITS.brandName),
    strength: textField(LIMITS.strength),
    dose: textField(LIMITS.dose, { required: true }),
    route: { type: String, enum: MEDICATION_ROUTES, required: true },
    routeOther: textField(LIMITS.routeOther),
    frequency: textField(LIMITS.frequency, { required: true }),
    duration: textField(LIMITS.duration),
    quantity: { type: Number, default: null, min: 1, max: LIMITS.quantity },
    quantityUnit: textField(LIMITS.quantityUnit),
    instructions: textField(LIMITS.instructions),
  },
  { _id: true }
);

const PrescriptionSchema = new mongoose.Schema(
  {
    ...orderLinkFields,

    items: {
      type: [PrescriptionItemSchema],
      validate: {
        validator: (items) => items.length >= 1 && items.length <= LIMITS.items,
        message: `A prescription holds 1 to ${LIMITS.items} medicines.`,
      },
    },
    // Care team only, never sent to the resident.
    notes: textField(LIMITS.notes),

    status: { type: String, enum: PRESCRIPTION_STATUSES, default: "draft", index: true },
    prescriber: { type: ObjectId, ref: "User", required: true, index: true },
    prescriberRole: { type: String, enum: STAFF_ROLES, required: true },
    issuedAt: { type: Date, default: null },
    endedAt: { type: Date, default: null },
    endedBy: { type: ObjectId, ref: "User", default: null },
    discontinueReason: textField(LIMITS.reason),

    statusHistory: { type: [statusHistorySchema(PRESCRIPTION_STATUSES)], default: () => [] },
  },
  { timestamps: true }
);

PrescriptionSchema.index({ medicalRecord: 1, createdAt: 1 });
PrescriptionSchema.index({ resident: 1, issuedAt: -1 });
PrescriptionSchema.index({ masterResidentId: 1, issuedAt: -1 });
PrescriptionSchema.index(
  { prescriber: 1, requestKey: 1 },
  { unique: true, partialFilterExpression: { requestKey: { $type: "string" } } }
);

module.exports = mongoose.model("Prescription", PrescriptionSchema, "prescriptions");
