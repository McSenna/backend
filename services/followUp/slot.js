"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const { FOLLOW_UP_HOURS } = require("../../config/bookingWindow");
const { resolveDurationMinutes } = require("../../config/consultationCategories");
const { listOpenStarts } = require("../../utils/slotAvailability");
const { lockBookingDay } = require("../appointment/dayLock");
const { loadBookedForMission } = require("../appointment/slotService");
const { addDays, dayStartOf } = require("../immunization/weeklyCalendar");
const { SLOT_OCCUPYING_STATUSES } = require("../queueScope");

const missionsOn = (day, session) =>
  MissionSchedule.find({ date: { $gte: day, $lt: addDays(day, 1) } }).sort({ createdAt: 1 }).session(session).lean();

const offers = (mission, categoryKey) =>
  mission.categories?.find((category) => category.categoryKey === categoryKey) ?? null;

const slotOf = (startIso, durationMinutes, missionId) => {
  const start = new Date(startIso);
  return { start, end: new Date(start.getTime() + durationMinutes * 60 * 1000), missionId, durationMinutes };
};

/** A time on a mission that offers the service, or null when every one is taken. */
const onMission = async ({ missions, categoryKey, session, excludeId, now, lock }) => {
  for (const mission of missions) {
    const durationMinutes = resolveDurationMinutes(categoryKey, offers(mission, categoryKey).durationMinutes);
    if (lock) await MissionSchedule.updateOne({ _id: mission._id }, { $inc: { bookingVersion: 1 } }, { session });
    const booked = await loadBookedForMission(mission._id, session);
    const [start] = listOpenStarts(mission, booked, durationMinutes, excludeId, now.getTime());
    if (start) return slotOf(start, durationMinutes, mission._id);
  }
  return null;
};

/** A time in the doctor's usual hours, clear of their visits and of anything on that day's missions. */
const onStandardHours = async ({ day, missions, categoryKey, doctorId, session, excludeId, now }) => {
  const booked = await Appointment.find({
    status: { $in: SLOT_OCCUPYING_STATUSES },
    slotStart: { $gte: day, $lt: addDays(day, 1) },
    $or: [{ scheduledProvider: doctorId }, { missionSchedule: { $in: missions.map((mission) => mission._id) } }],
  })
    .select("slotStart slotEnd _id")
    .session(session)
    .lean();
  const durationMinutes = resolveDurationMinutes(categoryKey);
  const [start] = listOpenStarts({ date: day, ...FOLLOW_UP_HOURS }, booked, durationMinutes, excludeId, now.getTime());
  return start ? slotOf(start, durationMinutes, null) : null;
};

/**
 * The first open time for a follow-up on one day, or null when the day is full.
 * A mission offering the service is the only place for it; without one the time
 * comes from the usual hours. `lock` is off for a look-ahead that books nothing.
 */
const findFollowUpSlot = async ({ categoryKey, dayKey, doctorId, session, excludeId = null, now = new Date(), lock = true }) => {
  const day = dayStartOf(dayKey);
  if (lock) await lockBookingDay(`provider:${doctorId}:${dayKey}`, session);
  const missions = await missionsOn(day, session);
  const offering = missions.filter((mission) => offers(mission, categoryKey));
  if (offering.length) return onMission({ missions: offering, categoryKey, session, excludeId, now, lock });
  return onStandardHours({ day, missions, categoryKey, doctorId, session, excludeId, now });
};

module.exports = { findFollowUpSlot };
