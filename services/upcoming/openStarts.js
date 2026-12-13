"use strict";

const { isQueuedService, resolveDurationMinutes } = require("../../config/consultationCategories");
const { FOLLOW_UP_HOURS } = require("../../config/bookingWindow");
const { listOpenStarts } = require("../../utils/slotAvailability");
const { UNATTACHED_SOURCES } = require("../appointment/slotService");
const { endOfPosition } = require("../immunization/weeklyCalendar");
const { openStartsOn } = require("../regularSchedule/calendar");

const MINUTE_MS = 60 * 1000;

const same = (a, b) => Boolean(a) && String(a) === String(b);

const toOpen = (start, durationMinutes, missionId = null) => ({ start, durationMinutes, missionId });

/** A mission counts its own visits, and the day's staff-set visits that have no mission. */
const bookedOnMission = (rows, missionId) =>
  rows.filter((row) => same(row.missionSchedule, missionId) || (!row.missionSchedule && UNATTACHED_SOURCES.includes(row.source) && isQueuedService(row.consultationType)));

/** Starts step every few minutes; keep those a whole visit apart, so the list stays readable. */
const spaced = (slots) =>
  [...slots]
    .reduce((kept, slot) => {
      const last = kept.at(-1);
      if (!last || slot.start - last.start >= last.durationMinutes * MINUTE_MS) kept.push(slot);
      return kept;
    }, []);

const byStart = (slots) => [...slots].sort((a, b) => a.start - b.start);

const fromHours = (hours, booked, durationMinutes, missionId, now) =>
  listOpenStarts(hours, booked, durationMinutes, null, now.getTime()).map((iso) => toOpen(new Date(iso), durationMinutes, missionId));

/** A doctor visit: on a mission that offers it, otherwise in the usual hours. */
const queuedStarts = ({ categoryKey, staffId, dayStart, rows, missions, now }) => {
  const offered = missions.flatMap((mission) => {
    const entry = mission.categories?.find((category) => category.categoryKey === categoryKey);
    if (!entry) return [];
    const minutes = resolveDurationMinutes(categoryKey, entry.durationMinutes);
    return fromHours(mission, bookedOnMission(rows, mission._id), minutes, mission._id, now);
  });
  if (missions.some((mission) => mission.categories?.some((category) => category.categoryKey === categoryKey))) return byStart(offered);

  const booked = rows.filter((row) => same(row.scheduledProvider, staffId) || missions.some((mission) => same(row.missionSchedule, mission._id)));
  return byStart(fromHours({ date: dayStart, ...FOLLOW_UP_HOURS }, booked, resolveDurationMinutes(categoryKey), null, now));
};

/** A BP or prenatal visit: the service's own positions that nothing occupies. */
const calendarStarts = ({ categoryKey, dayStart, rows, now }) => {
  const booked = rows.filter((row) => row.consultationType === categoryKey);
  return openStartsOn({ categoryKey, dayStart, booked, now }).map((start) =>
    toOpen(start, Math.round((endOfPosition(categoryKey, start) - start) / MINUTE_MS))
  );
};

const openStartsFor = (day) => (isQueuedService(day.categoryKey) ? queuedStarts(day) : calendarStarts(day));

module.exports = { openStartsFor, spaced };
