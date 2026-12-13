"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { listOpenStarts } = require("../../utils/slotAvailability");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { loadBookedForMission } = require("../appointment/slotService");
const { bookingWindowOf, clock } = require("../bookingWindow/window");
const { callMarkOf } = require("../queueCall/callOrder");
const { dayKeyOf } = require("../immunization/weeklyCalendar");
const { queueFilter } = require("../queueScope");

const LISTED = ["confirmed", "rescheduled", "processing", "completed"];

/** The first day of `month` and of the month after it; only this month and next are served. */
const monthBounds = (month, now) => {
  const [year, index] = calendarDayIn(now).split("-").map(Number);
  const allowed = [0, 1].map((offset) => dayKeyOf(new Date(year, index - 1 + offset, 1)).slice(0, 7));
  if (!allowed.includes(month)) {
    throw badRequest("The schedule shows this month and next month only.", ERROR_CODES.VALIDATION_ERROR);
  }
  const [y, m] = month.split("-").map(Number);
  return { start: new Date(y, m - 1, 1), end: new Date(y, m, 1) };
};

const tagsOf = (row) => {
  const source = row.source ?? "";
  const origin = source === "walk_in" ? "walk_in" : source === "doctor_follow_up" || source.startsWith("auto_") ? "follow_up" : "request";
  const mark = callMarkOf(row);
  return mark ? [origin, mark] : [origin];
};

const itemOf = (row) => ({
  id: String(row._id),
  slotStart: row.slotStart,
  queueNumber: row.queueNumber ?? null,
  name: row.childName || row.resident?.fullname || "",
  consultationType: row.consultationType,
  status: row.status,
  tags: tagsOf(row),
});

/** "open" or "full" for a coming mission that offers one of the caller's services; null otherwise. */
const missionState = async (mission, keys, now) => {
  const offered = mission.categories.filter((category) => keys === null || keys.includes(category.categoryKey));
  if (!offered.length || dayKeyOf(mission.date) < dayKeyOf(now)) return null;
  const booked = await loadBookedForMission(mission._id);
  const open = offered.some((category) => listOpenStarts(mission, booked, category.durationMinutes, null, now.getTime()).length > 0);
  return open ? "open" : "full";
};

const monthSchedule = async ({ month, categoryKeys, now = clock.now() }) => {
  const { start, end } = monthBounds(String(month ?? ""), now);
  const [rows, missions] = await Promise.all([
    Appointment.find({ ...queueFilter(categoryKeys), status: { $in: LISTED }, slotStart: { $gte: start, $lt: end } })
      .select("resident childName consultationType status slotStart queueNumber source callPriority callPriorityDay")
      .populate("resident", "fullname")
      .sort({ slotStart: 1, queueNumber: 1 })
      .lean(),
    MissionSchedule.find({ date: { $gte: start, $lt: end } }).lean(),
  ]);

  const days = new Map();
  const dayOf = (date) => {
    const key = dayKeyOf(new Date(date));
    if (!days.has(key)) days.set(key, { date: key, total: 0, mission: null, items: [] });
    return days.get(key);
  };
  for (const row of rows) {
    const day = dayOf(row.slotStart);
    day.items.push(itemOf(row));
    day.total += 1;
  }
  for (const mission of missions) {
    const state = await missionState(mission, categoryKeys, now);
    if (state) dayOf(mission.date).mission = state;
  }

  return {
    month,
    openThrough: bookingWindowOf(now).openThrough,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
};

module.exports = { monthSchedule };
