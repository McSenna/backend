"use strict";

const Appointment = require("../../models/Appointment");
const User = require("../../models/User");
const { isQueuedService } = require("../../config/consultationCategories");
const { HEALTH_CENTER_NAME } = require("../../config/healthCenter");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { priorityOf } = require("../../utils/priorityQueue");
const { notice } = require("../automaticScheduling/notice");
const { assertFollowUpDate } = require("./dateRules");

/** One follow-up per medical record: the unique automation keys carry this. */
const followUpKey = (recordId) => `follow-up:${recordId}`;

/**
 * Books the visit a doctor asked for, inside the completion's transaction, so the
 * record and the follow-up are saved together or not at all. Returns the new (or
 * already booked) visit, or null when this record asks for none.
 */
const bookDoctorFollowUp = async ({ record, visit, providerId, session, now = new Date() }) => {
  const categoryKey = visit.consultationType;
  if (record.providerRole !== "doctor" || !record.followUpDate || !isQueuedService(categoryKey)) return null;

  const key = followUpKey(record._id);
  const existing = await Appointment.findOne({ automationEventKey: key }).session(session);
  if (existing) return existing;

  const dayKey = calendarDayIn(record.followUpDate);
  const slot = await assertFollowUpDate({ dayKey, categoryKey, doctorId: providerId, session, now });
  const resident = await User.findById(visit.resident).select("dateOfBirth").session(session).lean();
  const { ageYears, group } = priorityOf(resident?.dateOfBirth, now);

  const [row] = await Appointment.create(
    [
      {
        resident: visit.resident,
        consultationType: categoryKey,
        source: "doctor_follow_up",
        automaticReason: "doctor_follow_up",
        sourceEncounter: record._id,
        clinicalDueOn: dayKey,
        scheduledProvider: providerId,
        status: "confirmed",
        missionSchedule: slot.missionId,
        assignedCategoryKey: categoryKey,
        assignedDurationMinutes: slot.durationMinutes,
        slotStart: slot.start,
        slotEnd: slot.end,
        assignedAt: now,
        approvedAt: now,
        ageTier: group,
        prioritySortKey: group,
        ageAtSubmission: ageYears,
        location: HEALTH_CENTER_NAME,
        automationActiveKey: key,
        automationEventKey: key,
        statusHistory: [{ status: "confirmed", timestamp: now, changedBy: providerId, note: "Follow-up set by the doctor at the visit" }],
      },
    ],
    { session }
  );
  await notice(row, "appointment_confirmed", session, row.slotStart.toISOString());
  return row;
};

module.exports = { bookDoctorFollowUp, followUpKey };
