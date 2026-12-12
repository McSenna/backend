"use strict";

// The admin dashboard's health summary: counts only. No names, record ids, readings or typed
// details leave these modules, so the card can never point at one person.
const { DAY_MS } = require("../../../utils/dateWindow");
const { todayManila } = require("../../immunization/calendar");
const { loadAllergySummary } = require("./allergies");
const { loadBloodPressureSummary } = require("./bloodPressure");
const { loadPrenatalSummary } = require("./prenatal");

const WINDOW_DAYS = 30;

const loadHealthSummary = async ({ now = new Date(), canSeeRanges }) => {
  const since = new Date(now.getTime() - WINDOW_DAYS * DAY_MS);
  const startOfToday = new Date(`${todayManila(now)}T00:00:00+08:00`);
  const [pregnancy, bloodPressure, allergies] = await Promise.all([
    loadPrenatalSummary({ since, startOfToday }),
    loadBloodPressureSummary({ since, now, canSeeRanges }),
    loadAllergySummary(),
  ]);
  return { windowDays: WINDOW_DAYS, pregnancy, bloodPressure, allergies, generatedAt: now.toISOString() };
};

module.exports = { loadHealthSummary, WINDOW_DAYS };
