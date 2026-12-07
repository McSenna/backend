"use strict";

const ProviderAbsence = require("../../models/ProviderAbsence");
const { ABSENCE_REASONS, ABSENCE_MAX_DAYS } = require("../../config/providerProfile");
const { dayKeyOf, dayStartOf } = require("../immunization/weeklyCalendar");
const { formatRange, rangesOverlap } = require("../holiday/holidayRules");
const { createSystemLog } = require("../systemLogService");
const { loadProvider } = require("./providerDirectory");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { isValidObjectId } = require("../../utils/objectId");

const FIELDS = ["startDate", "endDate", "reason"];
const DAY_MS = 24 * 60 * 60 * 1000;

const invalid = (message, field) => badRequest(message, ERROR_CODES.VALIDATION_ERROR, { fieldErrors: { [field]: message } });

const readDay = (raw, field, label) => {
  const dayStart = dayStartOf(raw);
  if (!dayStart) throw invalid(`Choose the ${label}, a real date like 2026-12-25.`, field);
  return dayKeyOf(dayStart);
};

const spanDays = (startDate, endDate) => Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / DAY_MS) + 1;

/** Time away from admin input. One day when no end date is sent; it may not be over already. */
const readAbsenceInput = (body = {}, now = new Date()) => {
  const unknown = Object.keys(body).filter((key) => !FIELDS.includes(key));
  if (unknown.length > 0) throw badRequest("Send only the start date, end date and reason.", ERROR_CODES.VALIDATION_ERROR);

  const startDate = readDay(body.startDate, "startDate", "first day away");
  const endDate = body.endDate == null || body.endDate === "" ? startDate : readDay(body.endDate, "endDate", "last day away");
  if (endDate < startDate) throw invalid("The last day can't be before the first day.", "endDate");
  if (spanDays(startDate, endDate) > ABSENCE_MAX_DAYS) throw invalid("Time away can cover up to one year. Add a second entry for longer.", "endDate");
  if (endDate < dayKeyOf(now)) throw invalid("Those days are over. Choose today or a later date.", "endDate");
  if (!ABSENCE_REASONS.includes(body.reason)) throw invalid("Choose leave, training or other.", "reason");
  return { startDate, endDate, reason: body.reason };
};

const serializeAbsence = (row) => ({ _id: String(row._id), startDate: row.startDate, endDate: row.endDate, reason: row.reason });

/** Current and upcoming time away for one provider, soonest first. Days that are over are left out. */
const listAbsences = async ({ userId, now = new Date() }) => {
  const user = await loadProvider(userId);
  const rows = await ProviderAbsence.find({ provider: user._id, endDate: { $gte: dayKeyOf(now) } }).sort({ startDate: 1 }).lean();
  return rows.map(serializeAbsence);
};

const logAbsence = ({ req, action, verb, user, absence }) =>
  createSystemLog({
    req,
    action,
    role: req.user.role,
    description: `Admin ${verb} time away for ${user.fullname}`,
    resource: "ProviderAbsence",
    resourceId: String(absence._id),
    // Dates only: the reason category stays on the record, out of the log.
    metadata: { targetUserId: String(user._id), startDate: absence.startDate, endDate: absence.endDate },
  });

// Two admins adding overlapping days at the same moment could both pass this
// check. That is harmless: time away only drives a warning.
const addAbsence = async ({ userId, body, req }) => {
  const input = readAbsenceInput(body);
  const user = await loadProvider(userId);
  const current = await ProviderAbsence.find({ provider: user._id, endDate: { $gte: input.startDate }, startDate: { $lte: input.endDate } }).lean();
  const clash = current.find((row) => rangesOverlap(row, input));
  if (clash) throw conflict(`These days overlap time away already marked for ${formatRange(clash)}. Remove that entry first, or choose other days.`, ERROR_CODES.CONFLICT);

  const absence = await ProviderAbsence.create({ ...input, provider: user._id, createdBy: req.user.userId });
  await logAbsence({ req, action: "PROVIDER_ABSENCE_ADDED", verb: "marked", user, absence });
  return serializeAbsence(absence);
};

const removeAbsence = async ({ userId, absenceId, req }) => {
  const user = await loadProvider(userId);
  if (!isValidObjectId(absenceId)) throw badRequest("A valid time away id is required.", ERROR_CODES.VALIDATION_ERROR);
  const absence = await ProviderAbsence.findOneAndDelete({ _id: absenceId, provider: user._id }).lean();
  if (!absence) throw notFound("That time away was not found. It may have been removed already.", ERROR_CODES.NOT_FOUND);
  await logAbsence({ req, action: "PROVIDER_ABSENCE_REMOVED", verb: "removed", user, absence });
  return { _id: String(absence._id) };
};

/** Ids of providers away on one day key. */
const awayOn = async (dayKey) => {
  const ids = await ProviderAbsence.distinct("provider", { startDate: { $lte: dayKey }, endDate: { $gte: dayKey } });
  return new Set(ids.map(String));
};

module.exports = { readAbsenceInput, listAbsences, addAbsence, removeAbsence, awayOn };
