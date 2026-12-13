"use strict";
// Slot writes for automatic immunization visits, inside the caller's transaction.
const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const { getCategory } = require("../../config/consultationCategories");
const { hasConflict } = require("../../utils/slotAvailability");
const { ageToTier } = require("../../utils/priorityQueue");
const { lockBookingDay } = require("../appointment/dayLock");
const { findHolidayOn } = require("../holiday/holidayStore");
const { addDays, ageOn, todayManila } = require("./calendar");
const { positionsOn } = require("./appointmentPlan");
const { loadBookedOnDay } = require("./weeklySlots");
const { nextImmunizationDay } = require("./nextVisitPlan");
const { recordImmunizationConfirmation } = require("./confirmationNotice");

const AUTO_SOURCE = "auto_immunization";

const dayOf = (row) => todayManila(row.slotStart);

/**
 * The first free position from `day` on. A full day, or a holiday, moves to the
 * next immunization day, within the booking horizon. A visit already on a day
 * later made a holiday is not moved by this: appointmentSync keeps a visit that
 * sits on its planned day.
 */
const findPosition = async ({ day, immunizationDays, now, excludeId = null, session }) => {
  const { bookingHorizonWeeks, durationMinutes } = getCategory("immunization");
  const last = addDays(day, bookingHorizonWeeks * 7);
  const duration = durationMinutes * 60000;
  for (let candidate = day; candidate <= last; candidate = nextImmunizationDay(addDays(candidate, 1), immunizationDays)) {
    if (await findHolidayOn(candidate, session)) continue;
    await lockBookingDay(`immunization:${candidate}`, session);
    const booked = await loadBookedOnDay("immunization", require("./weeklyCalendar").dayStartOf(candidate), session);
    const {availableProviders,providerAt}=require('../automaticScheduling/providers');
    const providers=await availableProviders('immunization',candidate,session);
    for(const provider of [...providers].sort((a,b)=>String(a._id).localeCompare(String(b._id))))await lockBookingDay(`provider:${provider._id}:${candidate}`,session);
    for(const start of positionsOn(candidate)){
      const end=new Date(start.getTime()+duration);
      if(start<=now||hasConflict(booked,start,end,excludeId))continue;
      const provider=await providerAt(providers,start,end,session,excludeId);
      if(provider)return {start,end,provider};
    }
  }
  return null;
};

const slotFields = ({ start, end, provider }, dueOn) => ({
  scheduledProvider: provider,
  location: require("../../config/healthCenter").HEALTH_CENTER_NAME,
  clinicalDueOn: dueOn,
  slotStart: start,
  slotEnd: end,
  immunizationSlotKey: start.toISOString(),
  immunizationTargetOn: dueOn,
});

const historyEntry = (status, now, actorId, note) => ({ status, timestamp: now, changedBy: actorId, note });

/** A new automatic visit for the verified mother's account, with its booking notice. */
const createAutoVisit = async ({ baby, account, plan, doseKeys, place, now, actorId, session }) => {
  const _id = new mongoose.Types.ObjectId();
  const ageYears = Math.floor(ageOn(baby.dateOfBirth, todayManila(now)).months / 12);
  const { durationMinutes } = getCategory("immunization");
  const [row] = await Appointment.create(
    [{
      _id,
      resident: account._id,
      consultationType: "immunization",
      source: AUTO_SOURCE,
      childName: baby.name,
      childDateOfBirth: new Date(`${baby.dateOfBirth}T00:00:00+08:00`),
      immunizationBabyId: baby._id,
      immunizationVisitKey: `auto:${baby._id}:${_id}`,
      immunizationDoseKeys: doseKeys,
      status: "confirmed",
      ageTier: ageToTier(ageYears),
      prioritySortKey: ageToTier(ageYears),
      ageAtSubmission: ageYears,
      ...slotFields(place, plan.date),
      clinicalDueOn: plan.doses.map(dose=>dose.dueOn).filter(Boolean).sort()[0] ?? plan.date,
      assignedCategoryKey: "immunization",
      assignedDurationMinutes: durationMinutes,
      assignedAt: now,
      assignedBy: actorId,
      approvedAt: now,
      statusHistory: [historyEntry("confirmed", now, actorId, "Booked from the baby vaccine schedule")],
    }],
    { session },
  );
  await recordImmunizationConfirmation({ appointment: row, recipientId: account._id, session });
  return row;
};

/** Moves a visit to its new due day. The parent hears about the new date. */
const moveAutoVisit = async ({ row, plan, doseKeys, place, now, actorId, session }) => {
  const moved = place.start.getTime() !== new Date(row.slotStart).getTime();
  row.set({ ...slotFields(place, plan.date), clinicalDueOn: plan.doses.map(dose=>dose.dueOn).filter(Boolean).sort()[0] ?? plan.date, immunizationDoseKeys: doseKeys, schedulingIssue: null });
  if (row.status === "pending") row.status = "confirmed";
  if (moved) {
    row.assignedAt = now;
    row.statusHistory.push(historyEntry(row.status, now, actorId, "Moved to the baby's next due date"));
  }
  if (row.isModified()) await row.save({ session });
  if (moved) await recordImmunizationConfirmation({ appointment: row, recipientId: row.resident, session });
  return row;
};

const cancelAutoVisit = async ({ row, reason, now, actorId, session }) => {
  row.set({ status: "cancelled", immunizationCancellationOrigin: "system", cancelReason: reason, slotStart: null, slotEnd: null, immunizationSlotKey: null });
  row.statusHistory.push(historyEntry("cancelled", now, actorId, reason));
  await row.save({ session });
};

module.exports = { AUTO_SOURCE, dayOf, findPosition, createAutoVisit, moveAutoVisit, cancelAutoVisit };
