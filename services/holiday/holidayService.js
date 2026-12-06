"use strict";

const Appointment = require("../../models/Appointment");
const { QUEUE_ACTIVE_STATUSES } = require("../../models/Appointment");
const Holiday = require("../../models/Holiday");
const { HOLIDAY_SOURCES } = require("../../models/Holiday");
const MissionSchedule = require("../../models/MissionSchedule");
const { conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { createSystemLog } = require("../systemLogService");
const { addDays, dayKeyOf, dayStartOf } = require("../immunization/weeklyCalendar");
const { formatRange, parseHolidayInput } = require("./holidayRules");

const LIST_LIMIT = 200;

const isNational = (holiday) => holiday.source === HOLIDAY_SOURCES.NATIONAL;

const toPublic = (holiday) => ({
  _id: String(holiday._id),
  name: holiday.name,
  startDate: holiday.startDate,
  endDate: holiday.endDate,
  source: isNational(holiday) ? HOLIDAY_SOURCES.NATIONAL : HOLIDAY_SOURCES.MANUAL,
  hidden: Boolean(holiday.hidden),
});

// Staff holidays may not overlap each other, but may cover a national day
// (a "Christmas break" around Dec 25): the feed adds those without asking.
const assertNoOverlap = async ({ startDate, endDate }, excludeId = null) => {
  const filter = { source: { $ne: HOLIDAY_SOURCES.NATIONAL }, startDate: { $lte: endDate }, endDate: { $gte: startDate } };
  if (excludeId) filter._id = { $ne: excludeId };
  const clash = await Holiday.findOne(filter).select("name startDate endDate").lean();
  if (!clash) return;
  throw conflict(
    `These dates overlap ${clash.name} (${formatRange(clash)}). Edit that holiday instead, or choose other dates.`,
    ERROR_CODES.HOLIDAY_OVERLAP
  );
};

/**
 * What already sits on the holiday's dates. Nothing is moved or cancelled: the
 * app has no policy for closing a booked day, so existing visits keep their
 * time and staff decide (kept, as the brief asks). Counts only, no patient data.
 */
const describeExisting = async ({ startDate, endDate }) => {
  const from = dayStartOf(startDate);
  const to = addDays(dayStartOf(endDate), 1);
  const [appointments, missions] = await Promise.all([
    Appointment.countDocuments({ status: { $in: QUEUE_ACTIVE_STATUSES }, slotStart: { $gte: from, $lt: to } }),
    MissionSchedule.countDocuments({ date: { $gte: from, $lt: to } }),
  ]);
  return { appointments, missions };
};

const logChange = ({ req, action, description, holiday }) =>
  createSystemLog({
    req,
    action,
    user: { _id: req.user.userId, role: req.user.role },
    role: req.user.role,
    description,
    resource: "Holiday",
    resourceId: String(holiday._id),
    metadata: { startDate: holiday.startDate, endDate: holiday.endDate },
  });

/**
 * Holidays that have not ended yet (or every one from `from`), earliest first.
 * Only staff who manage holidays see the national days they hid, to show them again.
 */
const listHolidays = async ({ from = null, includeHidden = false } = {}) => {
  const fromKey = from && dayStartOf(from) ? from : dayKeyOf(new Date());
  const filter = { endDate: { $gte: fromKey }, ...(includeHidden ? {} : { hidden: { $ne: true } }) };
  const rows = await Holiday.find(filter).sort({ startDate: 1 }).limit(LIST_LIMIT).lean();
  return rows.map(toPublic);
};

const createHoliday = async ({ req, payload, now = new Date() }) => {
  const input = parseHolidayInput(payload, now);
  await assertNoOverlap(input);
  const holiday = await Holiday.create({ ...input, createdBy: req.user.userId });
  await logChange({ req, action: "SCHEDULE_CREATED", description: "Holiday added", holiday });
  return { holiday: toPublic(holiday), existing: await describeExisting(input) };
};

const loadHoliday = async (id) => {
  const holiday = await Holiday.findById(assertValidObjectId(id, "holiday"));
  if (!holiday) throw notFound("That holiday no longer exists. Refresh the list.", ERROR_CODES.HOLIDAY_NOT_FOUND);
  return holiday;
};

const NATIONAL_LOCKED =
  "Philippine national holidays come from the public holiday calendar and can't be edited. Hide it if the date is wrong, then add the right date as your own holiday.";

const updateHoliday = async ({ req, id, payload, now = new Date() }) => {
  const holiday = await loadHoliday(id);
  if (isNational(holiday)) throw conflict(NATIONAL_LOCKED, ERROR_CODES.HOLIDAY_NATIONAL_LOCKED);
  const input = parseHolidayInput(payload, now);
  await assertNoOverlap(input, holiday._id);
  holiday.set({ ...input, updatedBy: req.user.userId });
  await holiday.save();
  await logChange({ req, action: "SCHEDULE_UPDATED", description: "Holiday updated", holiday });
  return { holiday: toPublic(holiday), existing: await describeExisting(input) };
};

/**
 * Removing a holiday reopens its days to booking; no appointment changes. A
 * national day is hidden instead of deleted, so the next sync does not bring it back.
 */
const deleteHoliday = async ({ req, id }) => {
  const holiday = await loadHoliday(id);
  if (isNational(holiday)) return setHidden({ req, holiday, hidden: true });
  await Holiday.deleteOne({ _id: holiday._id });
  await logChange({ req, action: "SCHEDULE_DELETED", description: "Holiday removed", holiday });
  return { deleted: true };
};

const setHidden = async ({ req, holiday, hidden }) => {
  holiday.set({ hidden, updatedBy: req.user.userId });
  await holiday.save();
  await logChange({ req, action: "SCHEDULE_UPDATED", description: hidden ? "National holiday hidden" : "National holiday shown again", holiday });
  return { holiday: toPublic(holiday), hidden };
};

/** Shows a hidden national day again, so it closes booking once more. */
const restoreHoliday = async ({ req, id }) => {
  const holiday = await loadHoliday(id);
  if (!isNational(holiday)) throw conflict("Only a hidden national holiday can be shown again.", ERROR_CODES.HOLIDAY_NATIONAL_LOCKED);
  const result = await setHidden({ req, holiday, hidden: false });
  return { ...result, existing: await describeExisting(holiday) };
};

module.exports = { listHolidays, createHoliday, updateHoliday, deleteHoliday, restoreHoliday, HOLIDAY_MANAGERS: ["doctor", "admin"] };
