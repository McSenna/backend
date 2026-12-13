"use strict";

const Appointment = require("../../models/Appointment");
const { resolveDurationMinutes } = require("../../config/consultationCategories");
const { getMissionDayWindows, isIntervalInsideWindows, hasConflict, listOpenStarts } = require("../../utils/slotAvailability");
const { QUEUED_KEYS, UNATTACHED_SOURCES, loadBookedForMission } = require("../appointment/slotService");
const { withMissionSlotLock } = require("../appointment/slotLock");
const { notice } = require("../automaticScheduling/notice");
const { addDays, startOfDay } = require("../immunization/weeklyCalendar");
const { BOOKED_STATUSES } = require("../queueScope");

const NOT_OFFERED = "The mission on this day does not offer this service. The follow-up keeps its time.";
const NO_ROOM = "The mission on this day has no room. The follow-up keeps its time.";

/** Doctor visits staff gave a date: follow-ups, and bookings made at the desk. */
const STAFF_DATED = { source: { $in: UNATTACHED_SOURCES }, consultationType: { $in: QUEUED_KEYS } };

/** Takes them off a mission that is being changed or removed. Their date and time stay. */
const detachFollowUps = (missionId) =>
  Appointment.updateMany(
    { missionSchedule: missionId, ...STAFF_DATED, status: { $in: BOOKED_STATUSES } },
    { $set: { missionSchedule: null, schedulingIssue: null } }
  );

const endOf = (start, minutes) => new Date(start.getTime() + minutes * 60 * 1000);

const fits = ({ mission, booked, start, minutes, id }) =>
  isIntervalInsideWindows(getMissionDayWindows(mission), start, endOf(start, minutes)) &&
  !hasConflict(booked, start, endOf(start, minutes), id);

/**
 * Settles one staff-dated visit against the mission, under the mission's lock. With
 * `mayMove` false only a follow-up that fits where it is gets adopted, so that
 * moving one never takes the time another could have kept.
 */
const settle = (mission, id, { mayMove, now }) =>
  withMissionSlotLock(mission._id, async (session) => {
    const row = await Appointment.findOne({ _id: id, status: { $in: BOOKED_STATUSES }, missionSchedule: null }).session(session);
    if (!row) return null;
    const offered = mission.categories.find((category) => category.categoryKey === row.consultationType);
    const minutes = offered
      ? resolveDurationMinutes(row.consultationType, offered.durationMinutes)
      : row.assignedDurationMinutes;
    const booked = await loadBookedForMission(mission._id, session, { attachedOnly: true });
    const keeps = fits({ mission, booked, start: row.slotStart, minutes, id: String(row._id) });

    if (keeps) {
      // A service the mission does not list still occupies the doctor's time on it.
      row.set({ missionSchedule: mission._id, assignedDurationMinutes: minutes, slotEnd: endOf(row.slotStart, minutes), schedulingIssue: offered ? null : NOT_OFFERED });
      await row.save({ session });
      return "adopted";
    }
    if (!mayMove) return null;

    const [open] = offered ? listOpenStarts(mission, booked, minutes, String(row._id), now.getTime()) : [];
    if (!open) {
      row.schedulingIssue = offered ? NO_ROOM : NOT_OFFERED;
      await row.save({ session });
      return "unplaced";
    }
    const previousSlotStart = row.slotStart;
    const start = new Date(open);
    row.schedulingHistory.push({ fromStart: previousSlotStart, fromEnd: row.slotEnd, toStart: start, toEnd: endOf(start, minutes), reason: "Moved into the mission's hours", at: now });
    row.set({ missionSchedule: mission._id, assignedDurationMinutes: minutes, slotStart: start, slotEnd: endOf(start, minutes), schedulingIssue: null });
    await row.save({ session });
    await notice(row, "appointment_rescheduled", session, start.toISOString(), { previousSlotStart });
    return "moved";
  });

/**
 * Brings the day's staff-dated visits onto a new or edited mission before anyone else is
 * placed on it, so their times are taken first. Never cancels one.
 */
const syncFollowUpsForMission = async (mission, { now = new Date() } = {}) => {
  await detachFollowUps(mission._id);
  const day = startOfDay(new Date(mission.date));
  const rows = await Appointment.find({
    ...STAFF_DATED,
    status: { $in: BOOKED_STATUSES },
    missionSchedule: null,
    slotStart: { $gte: day, $lt: addDays(day, 1) },
  })
    .sort({ slotStart: 1, createdAt: 1 })
    .select("_id")
    .lean();

  const counts = { adopted: 0, moved: 0, unplaced: 0 };
  const rest = [];
  for (const { _id } of rows) {
    if ((await settle(mission, _id, { mayMove: false, now })) === "adopted") counts.adopted += 1;
    else rest.push(_id);
  }
  for (const id of rest) {
    const outcome = await settle(mission, id, { mayMove: true, now });
    if (outcome) counts[outcome] += 1;
  }
  return counts;
};

module.exports = { syncFollowUpsForMission, detachFollowUps };
