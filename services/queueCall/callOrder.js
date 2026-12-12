"use strict";

const { getQueueRole } = require("../../config/consultationCategories");
const { priorityOf } = require("../../utils/priorityQueue");
const { dayKeyOf } = require("../immunization/weeklyCalendar");

// A visit still waiting for its turn. "processing" is the visit in the room.
const WAITING_STATUSES = Object.freeze(["confirmed", "rescheduled"]);

const timeOf = (value) => {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time;
};

const within = (value, { start, end }) => {
  const time = timeOf(value);
  return time >= start.getTime() && time < end.getTime();
};

/**
 * Checked in for today's visit. A check-in from an earlier day does not count:
 * the visit was moved since, and the resident has to check in again on the new day.
 */
const isCheckedInFor = (row, bounds) =>
  Boolean(row) && within(row.slotStart, bounds) && within(row.checkedInAt, bounds);

/** Waiting, checked in today, and so free to be called. Nobody else is ever called. */
const isCallable = (row, bounds) => WAITING_STATUSES.includes(row?.status) && isCheckedInFor(row, bounds);

const MARK_RANK = Object.freeze({ emergency: 0, priority: 1 });

/** The staff mark in force: null once the visit has moved off the day it was made for. */
const callMarkOf = (row) =>
  row?.callPriority && row.slotStart && row.callPriorityDay === dayKeyOf(new Date(row.slotStart)) ? row.callPriority : null;

const markRank = (row) => MARK_RANK[callMarkOf(row)] ?? 2;

/**
 * The project's priority groups (utils/priorityQueue.js), taken at call time as the
 * pending queue already does. An immunization is for the child, so the child's age counts.
 */
const callGroupOf = (row, now) => priorityOf(row?.childDateOfBirth ?? row?.resident?.dateOfBirth, now).group;

/**
 * Who is called first among the checked-in: a staff emergency or priority mark,
 * then the priority group, then the booked slot, then the id so two runs over the same rows always agree. A late check-in therefore
 * rejoins at its group and slot, not at the back of the line.
 */
const byCallOrder = (now) => (a, b) => {
  const mark = markRank(a) - markRank(b);
  if (mark !== 0) return mark;
  const group = callGroupOf(a, now) - callGroupOf(b, now);
  if (group !== 0) return group;
  const slot = timeOf(a.slotStart) - timeOf(b.slotStart);
  if (slot !== 0) return slot;
  return String(a._id ?? "").localeCompare(String(b._id ?? ""));
};

/** 1 for the next to be called, 2 after them, and so on; only callable rows get a rank. */
const rankCallOrder = (rows, bounds, now) => {
  const ranks = new Map();
  rows
    .filter((row) => isCallable(row, bounds))
    .sort(byCallOrder(now))
    .forEach((row, index) => ranks.set(String(row._id), index + 1));
  return ranks;
};

const withoutBirthDates = ({ childDateOfBirth, resident, ...row }) => {
  if (!resident || typeof resident !== "object") return { ...row, resident };
  const { dateOfBirth, ...person } = resident;
  return { ...row, resident: person };
};

/**
 * Today's schedule as staff see it: each row gets `callRank`, its place among the
 * checked-in patients of its own line (null when it cannot be called), and loses the
 * birth dates the ranking read, which the schedule never carried before.
 */
const withCallOrder = (rows, bounds, now = new Date()) => {
  const lines = new Map();
  rows.forEach((row) => {
    const role = getQueueRole(row.consultationType);
    lines.set(role, [...(lines.get(role) ?? []), row]);
  });
  const ranks = new Map();
  lines.forEach((lineRows) => rankCallOrder(lineRows, bounds, now).forEach((rank, id) => ranks.set(id, rank)));
  return rows.map(({ callPriorityDay, ...row }) => ({
    ...withoutBirthDates(row),
    callPriority: callMarkOf({ ...row, callPriorityDay }),
    callRank: ranks.get(String(row._id)) ?? null,
  }));
};

module.exports = { WAITING_STATUSES, isCheckedInFor, isCallable, callGroupOf, callMarkOf, byCallOrder, rankCallOrder, withCallOrder };
