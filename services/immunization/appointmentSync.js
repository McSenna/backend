"use strict";
// The one place a baby's automatic immunization appointment is created, moved,
// completed or cancelled (kape, 2026-11-25). Every clinical save calls it inside
// its own transaction, so web and mobile get the same result, and running it
// again changes nothing. `now` and `immunizationDays` are injectable for tests.
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const User = require("../../models/User");
const { verifiedAccountFilter } = require("./access");
const { todayManila } = require("./calendar");
const { planNextVisit, configuredImmunizationDays, isGiven } = require("./nextVisitPlan");
const { AUTO_SOURCE, dayOf, findPosition, createAutoVisit, moveAutoVisit, cancelAutoVisit } = require("./autoVisitPlacement");
const { recordCompletedVisit } = require("./visitRecord");
const { unverifiedOutcome, recordBookingOutcome } = require("./bookingOutcome");
const { isVisitCompletionOpen } = require("./completionWindow");

const OPEN = ["pending", "confirmed", "rescheduled", "processing"];

const doseOrder = (schedule) => schedule.vaccines.flatMap((vaccine) => vaccine.doses.map((dose) => dose.key));
const ordered = (schedule, keys) => {
  const order = doseOrder(schedule);
  return [...new Set(keys)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
};
const doseLabel = (schedule, key) => {
  const vaccine = schedule.vaccines.find((item) => item.doses.some((dose) => dose.key === key));
  return { key, shortName: vaccine.shortName || vaccine.name, doseNumber: vaccine.doses.findIndex((dose) => dose.key === key) + 1 };
};
const sameKeys = (a, b) => a.join() === b.join();

// On a visit's own day, a dose that fell due earlier belongs to that visit, even when
// the visit sits on a day that is not a configured immunization day, so saving the
// doses one by one ends where saving them together would.
const anchorToVisitDay = (plan, row, today) => {
  if (!plan || !row || dayOf(row) !== today) return plan;
  const pending = plan.pending.map((dose) => (dose.dueOn <= today ? { ...dose, visitOn: today } : dose));
  const date = pending.map((dose) => dose.visitOn).sort()[0];
  return { date, doses: pending.filter((dose) => dose.visitOn === date), pending };
};

const lastRecorder = (records) =>
  records.filter(isGiven).sort((a, b) => new Date(a.updatedAt ?? 0) - new Date(b.updatedAt ?? 0)).at(-1)?.recordedBy ?? null;

/** Brings one open visit in line with the plan. Returns it while it stays the baby's next visit, otherwise null. */
const settleVisit = async (row, ctx) => {
  const { schedule, given, now, actorId, session, records } = ctx;
  const plan = anchorToVisitDay(ctx.plan, row, ctx.today);
  const keys = row.immunizationDoseKeys;
  // Only a dose given since the visit was booked (or last moved) counts toward it:
  // an older given date restored by a correction belongs to an earlier visit.
  const since = todayManila(row.assignedAt ?? row.createdAt);
  const givenHere = keys.filter((key) => given.has(key) && ctx.givenOn.get(key) >= since);
  const samePlace = plan && row.slotStart && (plan.date === dayOf(row) || plan.date === row.immunizationTargetOn);
  if (samePlace) {
    const next = ordered(schedule, [...givenHere, ...plan.doses.map((dose) => dose.key)]);
    if (!sameKeys(next, keys)) {
      row.immunizationDoseKeys = next;
      await row.save({ session });
    }
    return row;
  }
  if (givenHere.length) {
    row.immunizationDoseKeys = ordered(schedule, givenHere);
    // Outside the session the visit waits with its recorded doses; the first pass inside
    // it closes the visit and books the next one (kape, 2026-11-26).
    if (!isVisitCompletionOpen(now, { weekdays: ctx.immunizationDays })) return row;
    const providerId = actorId ?? lastRecorder(records);
    await recordCompletedVisit({ appointment: row, babyId: ctx.baby._id, providerId, now, note: "Every dose for this visit was recorded", session });
    return null;
  }
  if (!plan) {
    await cancelAutoVisit({ row, reason: "No vaccine doses remain for this visit", now, actorId, session });
    return null;
  }
  const doseKeys = ordered(schedule, plan.doses.map((dose) => dose.key));
  // A visit under way, or one the parent moved, keeps its day; only its doses follow the plan.
  if (row.status !== "confirmed" && row.status !== "pending") {
    if (!sameKeys(doseKeys, keys)) {
      row.immunizationDoseKeys = doseKeys;
      await row.save({ session });
    }
    return row;
  }
  const place = await findPosition({ day: plan.date, immunizationDays: ctx.immunizationDays, now, excludeId: row._id, session });
  if (!place) {
    row.schedulingIssue = 'No eligible immunization slot or provider is available. Midwife review required.';
    await row.save({session});return row;
  }
  return moveAutoVisit({ row, plan, doseKeys, place, now, actorId, session });
};

// A visit the parent cancelled is not booked again for the same doses until a clinical record changes.
const parentDeclined = async (ctx, doseKeys) => {
  const lastChange = ctx.records.map((record) => new Date(record.updatedAt ?? 0)).sort((a, b) => a - b).at(-1) ?? new Date(0);
  return Appointment.exists({
    immunizationBabyId: ctx.baby._id, source: AUTO_SOURCE, status: "cancelled", immunizationCancellationOrigin: "resident",
    immunizationDoseKeys: doseKeys, updatedAt: { $gt: lastChange },
  }).session(ctx.session);
};

// A visit whose doses are all recorded but that waits for the session to close is awaiting completion.
const summarize = (row, ctx) => {
  if (!row.slotStart) return {state:'full',date:ctx.plan?.date,doses:[]};
  const remaining = row.immunizationDoseKeys.filter((key) => !ctx.given.has(key));
  const appointment = { _id: String(row._id), date: dayOf(row), slotStart: row.slotStart, doses: remaining.map((key) => doseLabel(ctx.schedule, key)) };
  return { state: remaining.length ? "scheduled" : "awaiting_completion", appointment };
};

const bookNextVisit = async (babyId, { session, now, actorId = null, immunizationDays = configuredImmunizationDays() }) => {
  const today = todayManila(now);
  const baby = await Baby.findById(babyId).session(session).lean();
  if (!baby) return { state: "missing" };
  const schedule = await Schedule.findOne({ version: baby.scheduleVersion, activationStatus: "active", effectiveOn: { $lte: today } }).session(session).lean();
  if (!schedule) return unverifiedOutcome({ baby, today, immunizationDays, session });
  const account = await User.findOne(verifiedAccountFilter(baby.motherMasterResidentId)).select("_id").session(session).lean();
  const records = await Dose.find({ babyId: baby._id }).session(session).lean();
  const givenOn = new Map(records.filter(isGiven).map((record) => [record.doseKey, record.administeredOn]));
  const given = new Set(givenOn.keys());
  const plan = planNextVisit({ dateOfBirth: baby.dateOfBirth, schedule, records, today, immunizationDays });
  const ctx = { baby, schedule, account, records, given, givenOn, plan, now, today, actorId, session, immunizationDays };

  // Past visits, completed ones and manually booked ones are never touched.
  const rows = await Appointment.find({ immunizationBabyId: baby._id, source: AUTO_SOURCE, status: { $in: OPEN } }).sort({ slotStart: 1 }).session(session);
  let open = null;
  for (const row of rows.filter((item) => !item.slotStart || dayOf(item) >= today)) {
    if (!account || String(row.resident) !== String(account._id)) {
      await cancelAutoVisit({ row, reason: "Verified account link unavailable", now, actorId, session });
    } else if (open) {
      await cancelAutoVisit({ row, reason: "Replaced by the baby's next immunization visit", now, actorId, session });
    } else {
      // A renamed baby's name follows onto the visit.
      if (row.childName !== baby.name) row.childName = baby.name;
      open = await settleVisit(row, ctx);
      if (open?.isModified()) await open.save({ session });
    }
  }
  if (open) return summarize(open, ctx);
  if (!plan) return { state: "complete" };
  const doses = plan.doses.map((dose) => doseLabel(schedule, dose.key));
  if (!account) return { state: "no_account", date: plan.date, doses };
  const doseKeys = ordered(schedule, plan.doses.map((dose) => dose.key));
  if (await parentDeclined(ctx, doseKeys)) return { state: "parent_cancelled", date: plan.date, doses };
  const place = await findPosition({ day: plan.date, immunizationDays, now, session });
  if (!place) return { state: "full", date: plan.date, doses };
  return summarize(await createAutoVisit({ baby, account, plan, doseKeys, place, now, actorId, session }), ctx);
};

/** Books, moves or withdraws the baby's next visit, and keeps on the baby what it decided. */
const syncImmunizationAppointment = async (babyId, options = {}) => {
  const now = options.now ?? new Date();
  const outcome = await bookNextVisit(babyId, { ...options, now });
  if (outcome.state !== "missing") await recordBookingOutcome(babyId, outcome, now, options.session);
  if (outcome.appointment?._id) await require('../automaticScheduling/immunizationHandoff').fulfillImmunizationRequests(babyId,outcome.appointment._id,{session:options.session,now});
  return outcome;
};

module.exports = { syncImmunizationAppointment, AUTO_SOURCE };
