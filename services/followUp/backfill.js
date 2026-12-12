"use strict";

const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const { isAppointmentSource } = require("../../config/medicalRecordSources");
const { CONSULTATION_CATEGORIES, isQueuedService } = require("../../config/consultationCategories");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { dayStartOf } = require("../immunization/weeklyCalendar");
const { bookDoctorFollowUp, followUpKey } = require("./book");

const DOCTOR_SERVICES = CONSULTATION_CATEGORIES.map((category) => category.key).filter(isQueuedService);

/** Doctor records from a completed visit whose follow-up date is still ahead and holds no appointment. */
const loadCandidates = async (now) => {
  const records = await MedicalRecord.find({
    providerRole: "doctor",
    serviceType: { $in: DOCTOR_SERVICES },
    followUpRequired: true,
    followUpDate: { $gte: dayStartOf(calendarDayIn(now)) },
    appointment: { $ne: null },
  })
    .sort({ completedAt: 1, _id: 1 })
    .lean();
  const fromVisits = records.filter((record) => isAppointmentSource(record.source) && record.resident);
  // Any status counts: a follow-up someone cancelled stays cancelled.
  const booked = await Appointment.find({ automationEventKey: { $in: fromVisits.map((record) => followUpKey(record._id)) } })
    .select("automationEventKey")
    .lean();
  const taken = new Set(booked.map((appointment) => appointment.automationEventKey));
  return fromVisits.filter((record) => !taken.has(followUpKey(record._id)));
};

const bookOne = async (record, now) => {
  const session = await mongoose.startSession();
  try {
    let created = null;
    await session.withTransaction(async () => {
      const visit = await Appointment.findById(record.appointment).session(session);
      created = visit ? await bookDoctorFollowUp({ record, visit, providerId: record.provider, session, now }) : null;
    });
    return created;
  } finally {
    await session.endSession();
  }
};

/**
 * Books the visits that older follow-up dates asked for. Writes nothing unless
 * `apply` is set. A date that cannot be kept (full, closed) is reported with its
 * reason and left for staff. Residents are notified of each visit booked.
 */
const backfillDoctorFollowUps = async ({ apply = false, now = new Date() } = {}) => {
  const candidates = await loadCandidates(now);
  const result = { candidates: candidates.length, created: 0, skipped: [] };
  if (!apply) return result;

  for (const record of candidates) {
    try {
      if (await bookOne(record, now)) result.created += 1;
      else result.skipped.push({ recordId: String(record._id), reason: "The visit it came from no longer exists." });
    } catch (error) {
      if (error?.statusCode !== 409) throw error;
      result.skipped.push({ recordId: String(record._id), reason: error.message });
    }
  }
  return result;
};

module.exports = { backfillDoctorFollowUps };
