"use strict";

const Appointment = require("../../models/Appointment");
const User = require("../../models/User");
const { dayInChargeOf, inChargeOf, patientOf } = require("./historyRules");
const { historyPipeline, ROW_FIELDS, ROW_SORT } = require("./historyQuery");

/** The most rows one PDF export carries. Past it the export says so and asks for a narrower filter. */
const EXPORT_ROW_CAP = 3000;

const PEOPLE_REFS = ["resident", "completedBy", "assignedBy", "missionCreatedBy"];
const CANCELLED = ["cancelled", "declined"];

const countWhere = (statuses) => ({ $sum: { $cond: [{ $in: ["$status", statuses] }, 1, 0] } });

// Figures for everything the filters match, not just the page on screen.
const SUMMARY_FACETS = {
  summary: [{ $group: { _id: null, total: { $sum: 1 }, completed: countWhere(["completed"]), cancelled: countWhere(CANCELLED) } }],
  dayCount: [{ $group: { _id: "$day" } }, { $count: "days" }],
};

/**
 * Every service's figures for the chosen dates. The service filter is left out
 * on purpose, so the overview always compares all of them.
 */
const loadServiceFigures = async ({ from, to, outcomes }) => {
  const groups = await Appointment.aggregate([
    ...historyPipeline({ from, to, category: "", outcomes }),
    { $group: { _id: "$consultationType", total: { $sum: 1 }, completed: countWhere(["completed"]), cancelled: countWhere(CANCELLED) } },
  ]);
  return groups
    .filter((group) => typeof group._id === "string" && group._id)
    .map((group) => ({ service: group._id, total: group.total, completed: group.completed, cancelled: group.cancelled }));
};

const summaryOf = (facet) => {
  const totals = facet.summary[0] ?? { total: 0, completed: 0, cancelled: 0 };
  return { total: totals.total, days: facet.dayCount[0]?.days ?? 0, completed: totals.completed, cancelled: totals.cancelled };
};

/** Replaces every staff and resident reference with `{ _id, fullname, role }`, in one query. */
const attachPeople = async (rows) => {
  const ids = new Set();
  rows.forEach((row) => PEOPLE_REFS.forEach((ref) => row[ref] && ids.add(String(row[ref]))));
  const people = await User.find({ _id: { $in: [...ids] } }).select("fullname role").lean();
  const byId = new Map(people.map((person) => [String(person._id), person]));
  return rows.map((row) => {
    const linked = { ...row };
    PEOPLE_REFS.forEach((ref) => {
      linked[ref] = row[ref] ? byId.get(String(row[ref])) ?? null : null;
    });
    return linked;
  });
};

const iso = (value) => (value instanceof Date ? value.toISOString() : null);

const present = (row) => {
  const inCharge = inChargeOf(row);
  return {
    id: String(row._id),
    day: row.day,
    status: row.status,
    service: row.consultationType,
    slotStart: iso(row.slotStart),
    slotEnd: iso(row.slotEnd),
    requestedAt: iso(row.createdAt),
    completedAt: iso(row.completedAt),
    missionDate: iso(row.missionDate),
    patient: patientOf(row),
    inCharge: inCharge ? { name: inCharge.name, role: inCharge.role, basis: inCharge.basis } : null,
  };
};

const presentDay = (day, rows) => ({
  day,
  count: rows.length,
  inCharge: dayInChargeOf(rows).map(({ name, role, count }) => ({ name, role, count })),
});

const groupByDay = (rows) => {
  const days = new Map();
  rows.forEach((row) => days.set(row.day, [...(days.get(row.day) ?? []), row]));
  return days;
};

const pageFacet = (page, limit) => ({
  $facet: {
    ...SUMMARY_FACETS,
    rows: [{ $sort: ROW_SORT }, { $skip: (page - 1) * limit }, { $limit: limit }, { $project: ROW_FIELDS }],
    // The row just before this page: when it shares the first row's day, that day began on an earlier page.
    ...(page > 1 ? { before: [{ $sort: ROW_SORT }, { $skip: (page - 1) * limit - 1 }, { $limit: 1 }, { $project: { day: 1 } }] } : {}),
  },
});

/**
 * One page of the history, newest day first. Each day on the page comes with
 * its whole-day count and staff in charge, even when the page shows only part
 * of that day's appointments.
 */
const loadHistoryPage = async ({ from, to, category, outcomes, page, limit }) => {
  const base = historyPipeline({ from, to, category, outcomes });
  // The service figures ignore the service filter, so they are their own query, run alongside.
  const [[facet], services] = await Promise.all([
    Appointment.aggregate([...base, pageFacet(page, limit)]),
    loadServiceFigures({ from, to, outcomes }),
  ]);

  const summary = summaryOf(facet);
  const pageDays = [...new Set(facet.rows.map((row) => row.day))];
  const dayRows = pageDays.length
    ? await Appointment.aggregate([...base, { $match: { day: { $in: pageDays } } }, { $project: ROW_FIELDS }])
    : [];
  const [rows, wholeDays] = await Promise.all([attachPeople(facet.rows), attachPeople(dayRows)]);
  const byDay = groupByDay(wholeDays);

  return {
    summary,
    services,
    days: pageDays.map((day, index) => ({
      ...presentDay(day, byDay.get(day) ?? []),
      continued: index === 0 && facet.before?.[0]?.day === day,
    })),
    appointments: rows.map(present),
    page,
    limit,
    total: summary.total,
    totalPages: Math.max(1, Math.ceil(summary.total / limit)),
  };
};

// A cut-off export would end part way through its oldest day; that day is left out so every day it shows is whole.
const wholeDaysOnly = (rows, truncated) => {
  if (!truncated || rows.length === 0) return rows;
  const lastDay = rows[rows.length - 1].day;
  const complete = rows.filter((row) => row.day !== lastDay);
  return complete.length > 0 ? complete : rows;
};

/** Every matching appointment, grouped by day, up to EXPORT_ROW_CAP rows. */
const loadHistoryExport = async ({ from, to, category }) => {
  const [facet] = await Appointment.aggregate([
    ...historyPipeline({ from, to, category }),
    { $facet: { ...SUMMARY_FACETS, rows: [{ $sort: ROW_SORT }, { $limit: EXPORT_ROW_CAP + 1 }, { $project: ROW_FIELDS }] } },
  ]);

  const truncated = facet.rows.length > EXPORT_ROW_CAP;
  const rows = await attachPeople(wholeDaysOnly(facet.rows.slice(0, EXPORT_ROW_CAP), truncated));
  const days = [...groupByDay(rows).entries()].map(([day, dayRows]) => ({
    ...presentDay(day, dayRows),
    appointments: dayRows.map(present),
  }));

  return { summary: summaryOf(facet), days, truncated, rowCap: EXPORT_ROW_CAP };
};

module.exports = { loadHistoryPage, loadHistoryExport, EXPORT_ROW_CAP };
