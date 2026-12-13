"use strict";

const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const ProviderAbsence = require("../../models/ProviderAbsence");
const { getCategory, isQueuedService } = require("../../config/consultationCategories");
const { holidayCovering } = require("../holiday/holidayRules");
const { listHolidaysBetween } = require("../holiday/holidayStore");
const { addDays, dayKeyOf, positionStarts, startOfDay } = require("../immunization/weeklyCalendar");
const { SLOT_OCCUPYING_STATUSES } = require("../queueScope");
const { openStartsFor, spaced } = require("./openStarts");

/** Everything that decides which times are open between two days, read once. */
const loadRange = async ({ staffId, from, to, session }) => {
  const fromKey = dayKeyOf(from);
  const toKey = dayKeyOf(addDays(to, -1));
  const [holidays, absences, missions, rows] = await Promise.all([
    listHolidaysBetween(fromKey, toKey, session),
    ProviderAbsence.find({ provider: staffId, startDate: { $lte: toKey }, endDate: { $gte: fromKey } }).session(session).lean(),
    MissionSchedule.find({ date: { $gte: from, $lt: to } }).sort({ createdAt: 1 }).session(session).lean(),
    Appointment.find({ status: { $in: SLOT_OCCUPYING_STATUSES }, slotStart: { $gte: from, $lt: to } })
      .select("slotStart slotEnd consultationType source missionSchedule scheduledProvider")
      .session(session)
      .lean(),
  ]);
  return { holidays, absences, missions, rows };
};

const onDay = (items, field, key) => items.filter((item) => dayKeyOf(new Date(item[field])) === key);

/** Why a day takes no booking before times are counted. Today belongs to walk-ins. */
const closureOf = ({ categoryKey, dayStart, dateKey, holiday, absences, now }) => {
  const today = startOfDay(now);
  if (dayStart < today) return "past";
  if (dayStart.getTime() === today.getTime()) return "ended";
  if (holiday) return "holiday";
  const away = absences.some((row) => row.startDate <= dateKey && row.endDate >= dateKey);
  return away || !getCategory(categoryKey).serviceWeekdays.includes(dayStart.getDay()) ? "closed" : null;
};

/** Each day's state and open times for one staff member's service. `days` are consecutive or one. */
const describeDays = async ({ categoryKey, staffId, days, now = new Date(), session = null }) => {
  const range = await loadRange({ staffId, from: days[0], to: addDays(days.at(-1), 1), session });

  const described = days.map((dayStart) => {
    const dateKey = dayKeyOf(dayStart);
    const holiday = holidayCovering(range.holidays, dateKey);
    const closure = closureOf({ categoryKey, dayStart, dateKey, holiday, absences: range.absences, now });
    const open = closure
      ? []
      : openStartsFor({
          categoryKey,
          staffId,
          dayStart,
          rows: onDay(range.rows, "slotStart", dateKey),
          missions: onDay(range.missions, "date", dateKey),
          now,
        });
    // `open` is every start that can be booked; `listed` is what the screen offers.
    const listed = isQueuedService(categoryKey) ? spaced(open) : open;
    const day = {
      dateKey,
      status: closure ?? (open.length ? "open" : "full"),
      openSlots: listed.length,
      totalSlots: closure || isQueuedService(categoryKey) ? listed.length : positionStarts(categoryKey, dayStart).length,
      open,
      listed,
    };
    return closure === "holiday" ? { ...day, holidayName: holiday.name } : day;
  });

  return { days: described, holidays: range.holidays };
};

module.exports = { describeDays };
