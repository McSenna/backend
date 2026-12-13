"use strict";

// Which records a request covers: the same records the resident already sees in
// Records (residentRecordFilter), narrowed by the requested dates and services.
// Ownership is read fresh from the account each time, so an unlinked master list
// identity drops out of a request that has not been prepared yet.

const MedicalRecord = require("../../models/MedicalRecord");
const { residentRecordFilter } = require("../medicalRecord/residentRecordQuery");
const { CONSULTATION_CATEGORIES } = require("../../config/consultationCategories");
const { parseCalendarDate } = require("../../utils/calendarDate");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { LIMITS } = require("../../config/recordRequests");

const SERVICE_KEYS = Object.freeze(CONSULTATION_CATEGORIES.map((category) => category.key));
const DAY_MS = 24 * 60 * 60 * 1000;
// Dates are Manila calendar days (UTC+8, no daylight saving).
const manilaDayStart = (dayKey) => new Date(`${dayKey}T00:00:00.000+08:00`);
const todayManila = () => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

const invalid = (message) => badRequest(message, ERROR_CODES.VALIDATION_ERROR);

/** Validates what the resident asked for and returns the stored scope. */
const readScope = (input) => {
  const mode = input?.mode === "range" ? "range" : input?.mode === "all" ? "all" : null;
  if (!mode) throw invalid("Choose all your records or a date range.");

  const requested = Array.isArray(input?.services) ? input.services.map(String) : [];
  const services = [...new Set(requested)];
  if (services.some((key) => !SERVICE_KEYS.includes(key))) throw invalid("Choose services from the list.");

  if (mode === "all") return { mode, from: null, to: null, services };

  const from = String(input?.from ?? "").trim();
  const to = String(input?.to ?? "").trim();
  if (!parseCalendarDate(from) || !parseCalendarDate(to)) throw invalid("Enter both dates of the range.");
  if (from > to) throw invalid("The start date must be on or before the end date.");
  if (to > todayManila()) throw invalid("The end date cannot be in the future.");
  if (Number(from.slice(0, 4)) < LIMITS.earliestYear) throw invalid(`The start date must be in ${LIMITS.earliestYear} or later.`);
  return { mode, from, to, services };
};

const scopeFilter = async (residentId, scope) => {
  const filter = { ...(await residentRecordFilter(residentId)) };
  const and = [];
  if (scope.mode === "range") {
    and.push({
      completedAt: { $gte: manilaDayStart(scope.from), $lt: new Date(manilaDayStart(scope.to).getTime() + DAY_MS) },
    });
  }
  if (scope.services?.length) and.push({ serviceType: { $in: scope.services } });
  return and.length ? { $and: [filter, ...and] } : filter;
};

const countScopeRecords = async (residentId, scope) =>
  MedicalRecord.countDocuments(await scopeFilter(residentId, scope));

/** Record dates and services only: what a reviewer needs to see what would be released. */
const listScopeSummary = async (residentId, scope) =>
  MedicalRecord.find(await scopeFilter(residentId, scope))
    .select("serviceType completedAt source immunizationBabyId")
    .sort({ completedAt: -1 })
    .limit(LIMITS.maxRecords + 1)
    .lean();

/** Full records for the PDF, populated the way the resident's own list is. */
const loadScopeRecords = async (residentId, scope) =>
  MedicalRecord.find(await scopeFilter(residentId, scope))
    .populate("immunizationBabyId", "name dateOfBirth")
    .populate("provider", "fullname role")
    .sort({ completedAt: 1 })
    .limit(LIMITS.maxRecords + 1)
    .lean();

module.exports = { readScope, countScopeRecords, listScopeSummary, loadScopeRecords, SERVICE_KEYS, todayManila };
