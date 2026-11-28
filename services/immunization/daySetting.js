"use strict";
// The immunization day setting (kape, 2026-11-28: stays Thursday, but the designated admin
// can change it). Saving it updates this server at once; the settings watcher in
// instantSync reloads it on every server sharing the database and re-plans automatic
// visits onto the new day. Visits a mother rescheduled keep their day.
const Appointment = require("../../models/Appointment");
const Settings = require("../../models/ImmunizationSettings");
const { QUEUE_ACTIVE_STATUSES } = require("../../models/Appointment");
const { DEFAULT_IMMUNIZATION_WEEKDAY, WEEKDAY_NAMES, isAllowedImmunizationWeekday, immunizationWeekday, setImmunizationWeekday } = require("../../config/immunizationDay");
const { badRequest, conflict } = require("../../utils/AppError");
const { runInTransaction } = require("../inventory/transactionRunner");
const { createRequiredSystemLog } = require("../systemLogService");
const { todayManila } = require("./calendar");

const ID = "immunization";
const AUTO_SOURCE = "auto_immunization";
const CONFLICT = "The immunization day changed in another session. Reload the page and try again.";

/** Reads the saved day into the runtime config. No record keeps the default (Thursday). */
const loadImmunizationDay = async () => {
  const saved = await Settings.findById(ID).lean();
  setImmunizationWeekday(saved?.weekday ?? DEFAULT_IMMUNIZATION_WEEKDAY);
  return immunizationWeekday();
};

const startOfToday = (now) => new Date(`${todayManila(now)}T00:00:00+08:00`);

/** What a change of day would touch, from today on: visits that move, visits that stay, prenatal per weekday. */
const changeImpact = async (now = new Date()) => {
  const upcoming = { status: { $in: QUEUE_ACTIVE_STATUSES }, slotStart: { $gte: startOfToday(now) } };
  const [movable, immunization, prenatal] = await Promise.all([
    Appointment.countDocuments({ ...upcoming, consultationType: "immunization", source: AUTO_SOURCE, status: "confirmed" }),
    Appointment.countDocuments({ ...upcoming, consultationType: "immunization" }),
    Appointment.aggregate([
      { $match: { ...upcoming, consultationType: "prenatal" } },
      { $group: { _id: { $dayOfWeek: { date: "$slotStart", timezone: "Asia/Manila" } }, count: { $sum: 1 } } },
    ]),
  ]);
  // $dayOfWeek counts Sunday as 1; Date#getDay() counts it as 0.
  const prenatalByWeekday = Object.fromEntries(prenatal.map((row) => [row._id - 1, row.count]));
  return { automaticVisits: movable, keptVisits: immunization - movable, prenatalByWeekday };
};

const settingsView = async ({ withImpact, canEdit }) => {
  const saved = await Settings.findById(ID).lean();
  const view = {
    weekday: saved?.weekday ?? immunizationWeekday(),
    revision: saved?.revision ?? 0,
    updatedAt: saved?.updatedAt ?? null,
  };
  return withImpact ? { ...view, canEdit, impact: await changeImpact() } : view;
};

/** Saves a new day with its audit entry in one transaction. Repeating the current day writes nothing. */
const changeImmunizationDay = async ({ req, weekday, revision }) => {
  if (!isAllowedImmunizationWeekday(weekday)) throw badRequest("Choose a day of the week, Sunday to Saturday.");
  if (!Number.isInteger(revision) || revision < 0) throw conflict(CONFLICT);
  const result = await runInTransaction(async (session) => {
    const before = await Settings.findById(ID).session(session).lean();
    if ((before?.revision ?? 0) !== revision) throw conflict(CONFLICT);
    const previous = before?.weekday ?? DEFAULT_IMMUNIZATION_WEEKDAY;
    if (previous === weekday) return { changed: false, weekday };
    const fields = { weekday, updatedBy: req.user.userId };
    const saved = before
      ? await Settings.findOneAndUpdate({ _id: ID, revision }, { $set: fields, $inc: { revision: 1 } }, { returnDocument: "after", runValidators: true, session }).lean()
      : (await Settings.create([{ _id: ID, ...fields, revision: 1 }], { session }))[0].toObject();
    if (!saved) throw conflict(CONFLICT);
    await createRequiredSystemLog({
      req,
      session,
      action: "IMMUNIZATION_DAY_CHANGED",
      description: `Designated administrator moved immunization from ${WEEKDAY_NAMES[previous]} to ${WEEKDAY_NAMES[weekday]}`,
      resource: "ImmunizationSettings",
      resourceId: ID,
      metadata: { previousWeekday: previous, newWeekday: weekday, revision: saved.revision },
    });
    return { changed: true, weekday };
  }, { required: true }).catch((error) => {
    // Two first saves racing to create the record: the loser reloads like any other conflict.
    if (error?.code === 11000) throw conflict(CONFLICT);
    throw error;
  });
  if (result.changed) setImmunizationWeekday(result.weekday);
  return settingsView({ withImpact: true, canEdit: true });
};

module.exports = { loadImmunizationDay, settingsView, changeImmunizationDay, changeImpact };
