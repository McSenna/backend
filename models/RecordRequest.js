"use strict";

// A resident's request for a copy of their medical records. It holds the scope,
// purpose, review decision, messages, delivery attempts and an append-only event
// trail. It never holds record contents: those are read fresh when an approved
// request is prepared (services/recordRequest).

const mongoose = require("mongoose");
const { STATUSES, DELIVERY_STATES, PURPOSE_VALUES, LIMITS } = require("../config/recordRequests");

const ACTOR_ROLES = ["resident", "doctor", "midwife", "system"];
const { ObjectId } = mongoose.Schema.Types;

const EventSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    at: { type: Date, required: true },
    actor: { type: ObjectId, ref: "User", default: null },
    actorRole: { type: String, enum: ACTOR_ROLES, required: true },
    from: { type: String, default: null },
    to: { type: String, default: null },
    // A code, never free text: events are read in the audit view.
    code: { type: String, default: null },
  },
  { _id: false }
);

const MessageSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ["info_request", "reply", "denial", "revocation"], required: true },
    author: { type: ObjectId, ref: "User", required: true },
    authorRole: { type: String, enum: ACTOR_ROLES, required: true },
    body: { type: String, required: true, trim: true, maxlength: LIMITS.messageMax },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const AttemptSchema = new mongoose.Schema(
  {
    at: { type: Date, required: true },
    by: { type: ObjectId, ref: "User", default: null },
    outcome: { type: String, enum: ["sent", "failed", "uncertain"], required: true },
    code: { type: String, default: null },
    messageId: { type: String, default: null },
  },
  { _id: false }
);

const DeliverySchema = new mongoose.Schema(
  {
    state: { type: String, enum: Object.values(DELIVERY_STATES), default: DELIVERY_STATES.NONE },
    leaseUntil: { type: Date, default: null },
    failureCode: { type: String, default: null },
    attempts: { type: [AttemptSchema], default: () => [] },
    recordCount: { type: Number, default: null },
    sentAt: { type: Date, default: null },
    messageId: { type: String, default: null },
  },
  { _id: false }
);

const DecisionSchema = new mongoose.Schema(
  {
    outcome: { type: String, enum: ["approved", "denied"], required: true },
    by: { type: ObjectId, ref: "User", required: true },
    byRole: { type: String, enum: ["doctor", "midwife"], required: true },
    at: { type: Date, required: true },
  },
  { _id: false }
);

const RecordRequestSchema = new mongoose.Schema(
  {
    resident: { type: ObjectId, ref: "User", required: true, immutable: true },
    requestKey: { type: String, required: true, maxlength: 64, immutable: true },

    scope: {
      type: new mongoose.Schema(
        {
          mode: { type: String, enum: ["all", "range"], required: true },
          from: { type: String, default: null },
          to: { type: String, default: null },
          services: { type: [String], default: () => [] },
        },
        { _id: false }
      ),
      required: true,
    },
    purpose: { type: String, enum: PURPOSE_VALUES, required: true },
    purposeDetails: { type: String, default: "", trim: true, maxlength: LIMITS.purposeDetailsMax },

    // The verified address the resident confirmed. Delivery also re-checks that it
    // is still the account's verified address.
    deliveryEmail: { type: String, required: true, lowercase: true, trim: true },

    status: { type: String, enum: Object.values(STATUSES), required: true },
    // True while the request is not finished. One open request per resident.
    open: { type: Boolean, required: true },
    // Bumped by every change; staff decisions must name the revision they saw.
    revision: { type: Number, default: 0 },

    submittedAt: { type: Date, required: true },
    approvedAt: { type: Date, default: null },
    infoRequestedAt: { type: Date, default: null },
    closedAt: { type: Date, default: null },

    decisions: { type: [DecisionSchema], default: () => [] },
    messages: { type: [MessageSchema], default: () => [] },
    events: { type: [EventSchema], default: () => [] },
    delivery: { type: DeliverySchema, default: () => ({}) },
  },
  { timestamps: true }
);

RecordRequestSchema.index({ resident: 1, requestKey: 1 }, { unique: true });
RecordRequestSchema.index(
  { resident: 1 },
  { unique: true, name: "one_open_request_per_resident", partialFilterExpression: { open: true } }
);
RecordRequestSchema.index({ resident: 1, submittedAt: -1 });
RecordRequestSchema.index({ status: 1, submittedAt: 1 });
RecordRequestSchema.index({ "delivery.state": 1, status: 1 });

module.exports = mongoose.model("RecordRequest", RecordRequestSchema, "record_requests");
module.exports.ACTOR_ROLES = ACTOR_ROLES;
