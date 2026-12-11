"use strict";

// Fields every prescription and laboratory request shares. Each order hangs off
// one medical record, which decides who may read it (the record's service for
// staff, the record's owner for residents). The other links are copied from the
// record when the order is made, for indexes and lists; access is never decided
// from the copies alone.

const mongoose = require("mongoose");
const { STAFF_ROLES } = require("../medicalRecord/encodedFields");
const { LIMITS } = require("../../config/clinicalOrders");

const { ObjectId } = mongoose.Schema.Types;

const statusHistorySchema = (statuses) =>
  new mongoose.Schema(
    {
      status: { type: String, enum: statuses, required: true },
      at: { type: Date, required: true },
      by: { type: ObjectId, ref: "User", required: true },
      byRole: { type: String, enum: STAFF_ROLES, required: true },
    },
    { _id: false }
  );

const orderLinkFields = {
  medicalRecord: { type: ObjectId, ref: "MedicalRecord", required: true, index: true },
  appointment: { type: ObjectId, ref: "Appointment", default: null },
  // The account of an appointment record; encoded records may have none.
  resident: { type: ObjectId, ref: "User", default: null, index: true },
  masterResidentId: { type: String, default: null, trim: true, maxlength: 40 },
  serviceType: { type: String, required: true, index: true },
  // Retry key from the form, so a double submit saves one order.
  requestKey: { type: String, default: null, maxlength: LIMITS.requestKey },
};

const textField = (maxlength, extra = {}) => ({ type: String, default: "", trim: true, maxlength, ...extra });

module.exports = { orderLinkFields, statusHistorySchema, textField, STAFF_ROLES };
