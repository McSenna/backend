"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const { isWeeklyService, validateDurationForCategory } = require("../../config/consultationCategories");
const { listOpenStarts } = require("../../utils/slotAvailability");
const { tagPendingAppointments, byPriorityThenCreated } = require("./triagePriority");
const { SLOT_OCCUPYING_STATUSES } = require("../queueScope");
const { isServiceDay } = require("../appointment/serviceDayRules");
const logger = require("../../utils/logger");

const PENDING_SELECT =
  "consultationType createdAt ageTier prioritySortKey ageAtSubmission reschedulePriorityAt childDateOfBirth clinicalDueOn schedulingNotBeforeOn source _id";

const buildMissionCategoryMap = (mission) => {
  const map = new Map();
  for (const category of mission.categories || []) {
    if (category?.categoryKey) map.set(category.categoryKey, category.durationMinutes);
  }
  return map;
};

const loadBookedSimulation = async (missionId) => {
  const booked = await Appointment.find({
    missionSchedule: missionId,
    status: { $in: SLOT_OCCUPYING_STATUSES },
  })
    .select("slotStart slotEnd _id")
    .lean();

  return booked.map((entry) => ({
    _id: entry._id,
    slotStart: entry.slotStart,
    slotEnd: entry.slotEnd,
  }));
};

const loadRankedPending = async (residentFields) => {
  const pending = await Appointment.find({ status: "pending" })
    .populate("resident", residentFields)
    .select(PENDING_SELECT)
    .exec();

  if (!pending.length) return pending;

  await tagPendingAppointments(pending);
  pending.sort(byPriorityThenCreated);
  return pending;
};

// Mission durations are checked when a mission is saved, so this only fires for
// a mission stored before a range changed. Its visits are skipped, never guessed.
const warnAboutUnusableDurations = (mission) => {
  for (const { categoryKey, durationMinutes } of mission.categories || []) {
    if (isWeeklyService(categoryKey) || validateDurationForCategory(categoryKey, durationMinutes).ok) continue;
    logger.warn("Mission service has no usable visit length; its queued requests are not placed on it", {
      missionScheduleId: String(mission._id),
      categoryKey,
      durationMinutes: durationMinutes ?? null,
    });
  }
};

const loadMissionQueue = async (missionScheduleId, residentFields) => {
  const mission = await MissionSchedule.findById(missionScheduleId).lean();
  if (!mission) return null;
  warnAboutUnusableDurations(mission);

  return {
    mission,
    missionCategoryMap: buildMissionCategoryMap(mission),
    bookedSim: await loadBookedSimulation(mission._id),
    pending: await loadRankedPending(residentFields),
  };
};

const planSlotFor = ({ appointment, mission, missionCategoryMap, bookedSim }) => {
  const categoryKey = appointment.consultationType;
  // Missions never place a weekly visit (immunization), even one an older mission still lists.
  if (isWeeklyService(categoryKey)) return null;
  const missionDurationMinutes = missionCategoryMap.get(categoryKey);
  if (!missionDurationMinutes) return null;
  if (!isServiceDay(categoryKey, mission.date)) return null;

  const validated = validateDurationForCategory(categoryKey, missionDurationMinutes);
  if (!validated.ok) return null;

  // Future starts only: triage also re-runs on a past mission when a resident
  // moves off it, and must never confirm someone into a time that has passed.
  const [slotStartIso] = listOpenStarts(mission, bookedSim, validated.durationMinutes, null);
  if (!slotStartIso) return null;
  const notBefore = [appointment.clinicalDueOn, appointment.schedulingNotBeforeOn].filter(Boolean).sort().at(-1);
  if (notBefore && require("../immunization/weeklyCalendar").dayKeyOf(new Date(slotStartIso)) < notBefore) return null;

  return { categoryKey, durationMinutes: validated.durationMinutes, slotStartIso };
};

module.exports = { loadMissionQueue, planSlotFor };
