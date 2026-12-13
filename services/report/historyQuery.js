"use strict";

const { CONSULTATION_CATEGORIES } = require("../../config/consultationCategories");
const { badRequest } = require("../../utils/AppError");

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const PAGE_SIZES = [25, 50];
const TIMEZONE = "Asia/Manila";

// A day key names a real calendar day: "2026-02-30" parses in some engines, so it must round-trip.
const readDay = (value, label) => {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const parsed = DATE_ONLY.test(raw) ? new Date(`${raw}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) {
    throw badRequest(`${label} must be a date like 2026-11-26.`);
  }
  return raw;
};

/** Today's day key in Manila, the health center's calendar. */
const manilaToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: TIMEZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

const readCategory = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw || raw === "all") return "";
  if (!CONSULTATION_CATEGORIES.some((category) => category.key === raw)) {
    throw badRequest("Service is not one of the health center's services.");
  }
  return raw;
};

const OUTCOMES = ["completed", "cancelled", "no_show", "upcoming", "waiting"];

/**
 * "completed,cancelled,no_show": only appointments in one of these states.
 * Empty is every appointment. A visit under way ("processing") has no outcome
 * here, so a dashboard bar's list never shows one (kape, 2026-12-14).
 */
const readOutcomes = (value) => {
  const raw = String(value ?? "").trim();
  if (!raw) return [];
  const outcomes = [...new Set(raw.split(",").map((item) => item.trim()).filter(Boolean))];
  if (outcomes.some((outcome) => !OUTCOMES.includes(outcome))) {
    throw badRequest("Outcome must be completed, cancelled, no_show, upcoming or waiting.");
  }
  return outcomes;
};

const readWhole = (value, fallback) => {
  const raw = String(value ?? "").trim();
  return /^\d+$/.test(raw) && Number(raw) >= 1 ? Math.min(Number(raw), 100000) : fallback;
};

/** The filters and page of a history request. Throws 400 for a malformed date or an unknown service. */
const readHistoryQuery = (query = {}) => {
  const today = manilaToday();
  // The report never reaches past today: an empty or later end stops there, so upcoming visits stay out.
  const chosenTo = readDay(query.to, "The end date");
  const to = chosenTo && chosenTo < today ? chosenTo : today;
  const chosenFrom = readDay(query.from, "The start date");
  const from = chosenFrom && chosenFrom > today ? today : chosenFrom;
  if (from && from > to) throw badRequest("The start date must be on or before the end date.");
  const limit = Number(query.limit);
  return {
    from,
    to,
    category: readCategory(query.category),
    outcomes: readOutcomes(query.outcomes),
    page: readWhole(query.page, 1),
    limit: PAGE_SIZES.includes(limit) ? limit : PAGE_SIZES[0],
  };
};

/**
 * The day an appointment belongs to in the history, the same rule as the
 * dashboard's appointments report: its slot, else its mission day, else when it
 * was completed. A request still waiting in the queue has no visit time yet, so
 * it is filed under the day it was made. Days are health center (Manila) days.
 */
const REPORT_AT = {
  $cond: [
    { $eq: ["$status", "pending"] },
    "$createdAt",
    { $ifNull: ["$slotStart", { $ifNull: ["$mission.date", { $ifNull: ["$completedAt", "$createdAt"] }] }] },
  ],
};

/**
 * One outcome as a match on the history's `day`. No status says "no show": a
 * confirmed or rescheduled visit with a time whose Manila day has passed is
 * one, the same rule as the dashboard's report (utils/noShow.ts in the app).
 * Every other booked visit is upcoming; a pending request is waiting.
 */
const outcomeMatch = (outcome, today) =>
  ({
    completed: { status: "completed" },
    cancelled: { status: { $in: ["cancelled", "declined"] } },
    no_show: {
      status: { $in: ["confirmed", "rescheduled"] },
      day: { $lt: today },
      $or: [{ slotStart: { $ne: null } }, { "mission.date": { $ne: null } }],
    },
    upcoming: {
      status: { $in: ["confirmed", "rescheduled"] },
      $or: [{ day: { $gte: today } }, { slotStart: null, "mission.date": null }],
    },
    waiting: { status: "pending" },
  })[outcome];

/** Matching appointments with `mission`, `reportAt` and `day` added, before any sort or page. */
const historyPipeline = ({ from, to, category, outcomes = [] }) => {
  const dayRange = {};
  if (from) dayRange.$gte = from;
  if (to) dayRange.$lte = to;

  return [
    ...(category ? [{ $match: { consultationType: category } }] : []),
    { $lookup: { from: "mission_schedules", localField: "missionSchedule", foreignField: "_id", as: "mission" } },
    { $addFields: { mission: { $arrayElemAt: ["$mission", 0] } } },
    { $addFields: { reportAt: REPORT_AT } },
    { $addFields: { day: { $dateToString: { format: "%Y-%m-%d", date: "$reportAt", timezone: TIMEZONE } } } },
    ...(from || to ? [{ $match: { day: dayRange } }] : []),
    ...(outcomes.length ? [{ $match: { $or: outcomes.map((outcome) => outcomeMatch(outcome, manilaToday())) } }] : []),
  ];
};

// Only what the report shows. Resident contact details, notes and reasons stay in the database.
const ROW_FIELDS = {
  day: 1,
  reportAt: 1,
  status: 1,
  consultationType: 1,
  slotStart: 1,
  slotEnd: 1,
  createdAt: 1,
  completedAt: 1,
  childName: 1,
  resident: 1,
  completedBy: 1,
  assignedBy: 1,
  missionDate: "$mission.date",
  missionCreatedBy: "$mission.createdBy",
};

// Newest day first; within a day, in the order the visits happen. _id keeps ties stable across pages.
const ROW_SORT = { day: -1, reportAt: 1, _id: 1 };

module.exports = { readHistoryQuery, manilaToday, historyPipeline, ROW_FIELDS, ROW_SORT, PAGE_SIZES, TIMEZONE };
