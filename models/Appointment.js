"use strict";

const mongoose = require("mongoose");

const AppointmentSchema = new mongoose.Schema(
  {
    resident: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
    consultationType: { type: String, required: true },
    description: { type: String, default: "", maxlength: 4000 },
    additionalNotes: { type: String, default: "", maxlength: 1000 },
    isUrgent: { type: Boolean, default: false },

    preferredProvider: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

    status: {
      type: String,
      enum: ["pending", "confirmed", "declined", "rescheduled", "processing", "completed", "cancelled"],
      default: "pending",
      index: true,
    },

    // Queue priority group, 1 to 6 by age, 7 when the birth date is unusable
    // (utils/priorityQueue.js). Rows saved before 2026-11-07 used 0 to 4 under the
    // older five-tier rule; a pending row is re-ranked on every queue read and run.
    ageTier: { type: Number, required: true, min: 0, max: 7 },
    prioritySortKey: { type: Number, required: true, min: 0, max: 7, index: true },
    // Despite the name, the age the last ranking used: ranking happens at allocation time.
    ageAtSubmission: { type: Number },

    missionSchedule: { type: mongoose.Schema.Types.ObjectId, ref: "MissionSchedule", default: null },
    assignedCategoryKey: { type: String, default: null },
    assignedDurationMinutes: { type: Number, default: null },
    slotStart: { type: Date, default: null },
    slotEnd: { type: Date, default: null },
    assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    assignedAt: { type: Date, default: null },

    // Set when a resident reschedules a first-slot service (immunization). Kept
    // apart from `status` so the priority survives a return to the pending queue;
    // the earliest timestamp goes first. Staff moves never set it.
    reschedulePriorityAt: { type: Date, default: null },

    // Random key the app sends with each booking attempt, so a retried or
    // double-tapped request returns the first booking instead of making another.
    bookingRequestKey: { type: String, default: null, maxlength: 64 },

    // Immunization only: the child the visit is for. The account holder is the parent.
    childName: { type: String, default: null, trim: true, maxlength: 120 },
    childDateOfBirth: { type: Date, default: null },
    // Set on immunization visits the system books from the baby's vaccine schedule.
    // Only these are ever moved, completed or cancelled by that sync.
    source: { type: String, enum: ["auto_immunization", "auto_bp_follow_up", "auto_prenatal", "auto_referral", "doctor_follow_up", "walk_in", null], default: null },
    // Set on BP checking visits booked by follow-up automation (services/bpFollowUp). `key` is
    // patient:record:week and unique, so a retried or concurrent run never books a week twice.
    // A system cancellation clears it so the week can be booked again; a resident's keeps it.
    bpFollowUp: {
      type: new mongoose.Schema(
        {
          key: { type: String, default: null },
          record: { type: mongoose.Schema.Types.ObjectId, ref: "MedicalRecord", required: true },
          period: { type: Number, required: true, min: 1 },
          configRevision: { type: Number, required: true },
        },
        { _id: false }
      ),
      default: undefined,
    },
    // Immunization only: the slot start while the visit holds its position, null
    // once it is cancelled or declined. Unique, so no two active visits share a time.
    immunizationSlotKey: { type: String, default: null },
    immunizationBabyId: { type: mongoose.Schema.Types.ObjectId, ref: "Baby", default: null, index: true },
    immunizationVisitKey: { type: String, default: null },
    immunizationCancellationOrigin: { type: String, enum: ["system", "resident", null], default: null },
    immunizationTargetOn: { type: String, default: null },
    immunizationDoseKeys: { type: [String], default: [] },
    immunizationAccountHistory: {type:[new mongoose.Schema({previous:{type:mongoose.Schema.Types.ObjectId,ref:'User'},current:{type:mongoose.Schema.Types.ObjectId,ref:'User'},actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},at:Date,reason:String},{_id:false})],default:[]},

    requestedImmunizationBabyId: { type: mongoose.Schema.Types.ObjectId, ref: "Baby", default: null },
    supersededBy: { type: mongoose.Schema.Types.ObjectId, ref: "Appointment", default: null },
    careEpisode: { type: mongoose.Schema.Types.ObjectId, ref: "CareEpisode", index: true },
    sourceEncounter: { type: mongoose.Schema.Types.ObjectId, ref: "MedicalRecord" },
    clinicalDueOn: String,
    schedulingNotBeforeOn: String,
    timeZone: { type: String, default: () => require("../utils/businessCalendar").BUSINESS_TIME_ZONE },
    schedulingHistory: { type: [new mongoose.Schema({ fromStart: Date, fromEnd: Date, toStart: Date, toEnd: Date, reason: String, actor: {type:mongoose.Schema.Types.ObjectId,ref:"User"}, at: Date },{_id:false})], default: [] },
    prenatalMilestone: Number,
    automaticReason: String,
    // Present only while this purpose has an active next appointment.
    automationActiveKey: String,
    automationEventKey: String,
    schedulingIssue: String,
    schedulingDelayDays: Number,
    scheduledProvider: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    location: String,

    declineReason: { type: String, default: "", maxlength: 1000 },
    cancelReason: { type: String, default: "", maxlength: 1000 },

    approvedAt: { type: Date, default: null },

    // Set by the resident on the visit day (services/queueCall/checkIn.js). Only a
    // check-in made on the day the slot falls on counts, so a visit moved to another
    // day after checking in has to be checked in again.
    checkedInAt: { type: Date, default: null },

    processingAt: { type: Date, default: null },

    completedAt: { type: Date, default: null },

    completedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },

    medicalRecord: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "MedicalRecord",
      default: null,
    },

    statusHistory: {
      type: [
        {
          _id: false,
          status: {
            type: String,
            enum: ["pending", "confirmed", "declined", "rescheduled", "processing", "completed", "cancelled"],
            required: true,
          },
          timestamp: { type: Date, required: true },
          changedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
          note: { type: String, default: "", maxlength: 300 },
        },
      ],
      default: () => [],
    },
  },
  { timestamps: true }
);

const QUEUE_ACTIVE_STATUSES = Object.freeze(["confirmed", "rescheduled", "processing"]);

const COMPLETABLE_STATUSES = Object.freeze(["confirmed", "rescheduled", "processing"]);

function pushStatusHistory(appointment, status, changedBy = null, note = "") {
  const history = appointment.statusHistory || [];
  const last = history[history.length - 1];
  if (last && last.status === status) return;
  history.push({
    status,
    timestamp: new Date(),
    changedBy: changedBy || null,
    note: typeof note === "string" ? note.slice(0, 300) : "",
  });
  appointment.statusHistory = history;
}

AppointmentSchema.index({ status: 1, prioritySortKey: 1, createdAt: 1 });
AppointmentSchema.index({ missionSchedule: 1, slotStart: 1 });
// One service line's visits for a day: the call-in queue (services/queueCall).
AppointmentSchema.index({ consultationType: 1, slotStart: 1, status: 1 });

AppointmentSchema.index({ status: 1, completedAt: -1 });
AppointmentSchema.index({ immunizationVisitKey: 1 }, { unique: true, partialFilterExpression: { immunizationVisitKey: { $type: "string" } } });

AppointmentSchema.index({ "bpFollowUp.key": 1 }, { unique: true, partialFilterExpression: { "bpFollowUp.key": { $type: "string" } } });

AppointmentSchema.index(
  { immunizationSlotKey: 1 },
  { unique: true, partialFilterExpression: { immunizationSlotKey: { $type: "string" } } }
);

// Older and staff-created rows have no key, so only keyed bookings are unique.
AppointmentSchema.index(
  { resident: 1, bookingRequestKey: 1 },
  { unique: true, partialFilterExpression: { bookingRequestKey: { $type: "string" } } }
);

AppointmentSchema.index({ automationActiveKey: 1 }, { unique: true, partialFilterExpression: { automationActiveKey: { $type: "string" } } });
AppointmentSchema.index({ automationEventKey: 1 }, { unique: true, partialFilterExpression: { automationEventKey: { $type: "string" } } });
AppointmentSchema.index({ status: 1, automaticReason: 1 });
AppointmentSchema.index({ scheduledProvider: 1, status: 1, slotStart: 1, slotEnd: 1 });

const Appointment = mongoose.model("Appointment", AppointmentSchema, "appointments");

module.exports = Appointment;
module.exports.QUEUE_ACTIVE_STATUSES = QUEUE_ACTIVE_STATUSES;
module.exports.COMPLETABLE_STATUSES = COMPLETABLE_STATUSES;
module.exports.pushStatusHistory = pushStatusHistory;
