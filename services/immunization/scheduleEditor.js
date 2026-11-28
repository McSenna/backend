"use strict";
// The admin's vaccine schedule screen. An edit changes the schedule IN PLACE, so every baby
// on it follows and their automatic visits are re-planned by the schedule watcher in
// instantSync (kape, 2026-11-28). Only the designated admin saves; the route enforces it.
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const { conflict, notFound } = require("../../utils/AppError");
const { runInTransaction } = require("../inventory/transactionRunner");
const { createRequiredSystemLog } = require("../systemLogService");
const { todayManila } = require("./calendar");
const { ensureInitialSchedule } = require("./registry");
const { validateScheduleContent, assertRecordedDosesKept, SCHEDULE_LIMITS } = require("./scheduleRules");

const CONFLICT = "The vaccine schedule changed in another session. Reload it and try again.";

/** The schedule new babies get: the latest active one, or the seed while it awaits verification. */
const editableSchedule = async (session = null) => {
  const seed = await ensureInitialSchedule();
  const active = await Schedule.findOne({ activationStatus: "active", effectiveOn: { $lte: todayManila() } })
    .sort({ effectiveOn: -1, version: -1 })
    .session(session)
    .lean();
  return active ?? (await Schedule.findById(seed._id).session(session).lean());
};

/** Dose keys recorded (given, drafted or corrected) for any baby on this schedule. */
const recordedDoseKeys = async (version, session = null) => {
  const babyIds = await Baby.find({ scheduleVersion: version }).distinct("_id").session(session);
  if (!babyIds.length) return [];
  return Dose.find({ babyId: { $in: babyIds } }).distinct("doseKey").session(session);
};

const present = (schedule, extra) => ({
  version: schedule.version,
  title: schedule.title,
  activationStatus: schedule.activationStatus,
  effectiveOn: schedule.effectiveOn,
  revision: schedule.revision ?? 0,
  updatedAt: schedule.updatedAt ?? null,
  slots: schedule.slots,
  vaccines: schedule.vaccines,
  limits: SCHEDULE_LIMITS,
  ...extra,
});

const readScheduleForAdmin = async ({ canEdit }) => {
  const schedule = await editableSchedule();
  const [recordedDoses, babyCount] = await Promise.all([
    recordedDoseKeys(schedule.version),
    Baby.countDocuments({ scheduleVersion: schedule.version }),
  ]);
  return { schedule: present(schedule, { recordedDoses, babyCount }), canEdit };
};

const revisionFilter = (revision) =>
  revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision };

/** Saves the admin's ages and vaccines over the current schedule, with its audit entry, in one transaction. */
const saveScheduleEdit = async ({ req, body }) => {
  const revision = body?.revision;
  if (!Number.isInteger(revision) || revision < 0) throw conflict(CONFLICT);
  const content = validateScheduleContent({ slots: body.slots, vaccines: body.vaccines });
  const saved = await runInTransaction(async (session) => {
    const current = await editableSchedule(session);
    if (!current || current.version !== body.version) throw notFound("That vaccine schedule is no longer the one in use. Reload the page.");
    assertRecordedDosesKept(current.vaccines, content.vaccines, await recordedDoseKeys(current.version, session));
    const updated = await Schedule.findOneAndUpdate(
      { _id: current._id, ...revisionFilter(revision) },
      { $set: { slots: content.slots, vaccines: content.vaccines, updatedBy: req.user.userId }, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true, session },
    ).lean();
    if (!updated) throw conflict(CONFLICT);
    const doseCount = (vaccines) => vaccines.reduce((sum, vaccine) => sum + vaccine.doses.length, 0);
    await createRequiredSystemLog({
      req,
      session,
      action: "VACCINE_SCHEDULE_UPDATED",
      description: "Designated administrator edited the vaccine schedule",
      resource: "VaccineSchedule",
      resourceId: String(updated._id),
      metadata: {
        version: updated.version,
        revision: updated.revision,
        before: { ages: current.slots.length, vaccines: current.vaccines.length, doses: doseCount(current.vaccines) },
        after: { ages: updated.slots.length, vaccines: updated.vaccines.length, doses: doseCount(updated.vaccines) },
      },
    });
    return updated;
  }, { required: true });
  return readScheduleForAdmin({ canEdit: true }).then((view) => ({ ...view, schedule: { ...view.schedule, revision: saved.revision } }));
};

module.exports = { readScheduleForAdmin, saveScheduleEdit, editableSchedule };
