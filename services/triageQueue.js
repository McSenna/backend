"use strict";

const Appointment = require("../models/Appointment");
const MissionSchedule = require("../models/MissionSchedule");
const { loadMissionQueue, planSlotFor } = require("./triage/missionQueueContext");
const { announceAutoConfirm } = require("./triage/autoConfirmNotifier");
const { loadBookedForMission } = require("./appointment/slotService");
const { withMissionSlotLock } = require("./appointment/slotLock");
const { QUEUE_ACTIVE_STATUSES } = require("../models/Appointment");
const { todayBounds } = require("../utils/dateWindow");
const { dayKeyOfDate } = require("./holiday/holidayRules");
const { findHolidayOn } = require("./holiday/holidayStore");
const { doctorOnDutyLabel } = require("./provider/doctorOnDuty");
const { bookingWindowOf, isWindowExempt } = require("./bookingWindow/window");

const normalizeDayStart = (value) => {
  const date = new Date(value);
  date.setHours(0, 0, 0, 0);
  return date;
};

// The rule resident booking already had: one active visit per service per day.
// A resident with two queued checkups gets them on different mission days.
const hasSameDayVisit = (appointment, mission, session) => {
  const residentId = appointment.resident?._id ?? appointment.resident;
  const { start, end } = todayBounds(mission.date);
  return Appointment.exists({
    _id: { $ne: appointment._id },
    resident: residentId,
    consultationType: appointment.consultationType,
    status: { $in: QUEUE_ACTIVE_STATUSES },
    slotStart: { $gte: start, $lt: end },
  }).session(session);
};

const claimPendingAppointment = ({ appointment, mission, missionCategoryMap, staffId, now }) =>
  withMissionSlotLock(mission._id, async (session) => {
    // Plan against the slots committed right now, not the snapshot the queue was
    // ranked from: a reschedule or staff booking may have taken a slot since.
    // Re-read under the lock: a holiday added since the queue was ranked stops the placement.
    if (await findHolidayOn(dayKeyOfDate(mission.date), session)) return null;
    if (mission.providers?.length) {
      const providers = await require("./automaticScheduling/providers").availableProviders(appointment.consultationType, dayKeyOfDate(mission.date), session, mission.providers);
      if (!providers.length) return null;
    }
    const booked = await loadBookedForMission(mission._id, session);
    const plan = planSlotFor({ appointment, mission, missionCategoryMap, bookedSim: booked });
    if (!plan) return null;
    if (await hasSameDayVisit(appointment, mission, session)) return null;

    const slotStart = new Date(plan.slotStartIso);
    const slotEnd = new Date(slotStart.getTime() + plan.durationMinutes * 60 * 1000);

    // The status filter is the guard against a second run, or a staff action,
    // placing the same request twice: only one update can see it pending.
    return Appointment.findOneAndUpdate(
      { _id: appointment._id, status: "pending" },
      {
        $push: {
          statusHistory: {
            status: "confirmed",
          schedulingIssue: null,
            timestamp: now,
            changedBy: staffId ?? null,
            note: "Scheduled automatically from the queue",
          },
        },
        $set: {
          ageTier: appointment.ageTier,
          prioritySortKey: appointment.prioritySortKey,
          ageAtSubmission: appointment.ageAtSubmission,

          missionSchedule: mission._id,
          assignedCategoryKey: plan.categoryKey,
          assignedDurationMinutes: plan.durationMinutes,
          slotStart,
          slotEnd,
          assignedBy: staffId ?? null,
          assignedAt: now,
          approvedAt: now,
          status: "confirmed",
          schedulingIssue: null,
        },
      },
      { returnDocument: "after", session }
    );
  });

// `quietId` is a visit being replaced: its reschedule notice already tells the resident.
const processMissionSchedulePriorityQueue = async (missionScheduleId, { staffId, quietId = null } = {}) => {
  const queue = await loadMissionQueue(missionScheduleId, "dateOfBirth fullname email");
  if (!queue) {
    return { assigned: 0, missionScheduleId, reason: "Mission schedule not found" };
  }

  const { mission, missionCategoryMap, bookedSim, pending } = queue;
  if (!pending.length) return { assigned: 0, missionScheduleId };
  // A mission on a holiday keeps the visits it has, but the queue places nobody new there.
  if (await findHolidayOn(dayKeyOfDate(mission.date))) return { assigned: 0, missionScheduleId, reason: "Holiday" };

  // The doctor on duty, never whoever happened to trigger this run (often an admin).
  const doctorLabel = await doctorOnDutyLabel(mission);
  const now = new Date();
  // Resident requests wait until their month opens. Staff assignment is not held by this.
  const pastWindow = dayKeyOfDate(mission.date) > bookingWindowOf().openThrough;
  let assigned = 0;

  for (const appointment of pending) {
    if (pastWindow && !isWindowExempt(appointment)) continue;
    // Cheap pre-check on the snapshot; the claim re-plans under the lock.
    if (!planSlotFor({ appointment, mission, missionCategoryMap, bookedSim })) continue;

    const updated = await claimPendingAppointment({ appointment, mission, missionCategoryMap, staffId, now });
    if (!updated) continue;

    if (String(appointment._id) !== String(quietId)) announceAutoConfirm({ appointment, updated, staffId, doctorLabel });

    bookedSim.push({
      _id: updated._id,
      slotStart: updated.slotStart,
      slotEnd: updated.slotEnd,
    });
    assigned += 1;
  }

  return { assigned, missionScheduleId };
};

const getFirstAssignablePendingAppointmentForMission = async (missionScheduleId) => {
  const queue = await loadMissionQueue(missionScheduleId, "dateOfBirth");
  if (!queue) return null;

  const { mission, missionCategoryMap, bookedSim, pending } = queue;
  if (!pending.length) return null;
  if (await findHolidayOn(dayKeyOfDate(mission.date))) return null;

  for (const appointment of pending) {
    const plan = planSlotFor({ appointment, mission, missionCategoryMap, bookedSim });
    if (!plan) continue;

    return {
      appointmentId: appointment._id,
      priorityTag: appointment.prioritySortKey,
      categoryKey: plan.categoryKey,
      durationMinutes: plan.durationMinutes,
      suggestedSlotStart: plan.slotStartIso,
    };
  }

  return null;
};

const processUpcomingMissionSchedulesPriorityQueue = async ({ staffId, quietId = null } = {}) => {
  const today = normalizeDayStart(new Date());

  const missions = await MissionSchedule.find({ date: { $gte: today } })
    .sort({ date: 1, createdAt: 1 })
    .select("_id")
    .lean();

  let totalAssigned = 0;
  for (const mission of missions) {
    const result = await processMissionSchedulePriorityQueue(mission._id, { staffId, quietId });
    totalAssigned += result.assigned || 0;
    if ((await Appointment.countDocuments({ status: "pending" })) === 0) break;
  }

  return { totalAssigned };
};

module.exports = {
  processMissionSchedulePriorityQueue,
  processUpcomingMissionSchedulesPriorityQueue,
  getFirstAssignablePendingAppointmentForMission,
};
