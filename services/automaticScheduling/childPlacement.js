'use strict';
// A resident's immunization request for a child with no linked vaccine checklist:
// the first open position on the immunization day. The midwife's checklist is untouched.
const { getCategory } = require('../../config/consultationCategories');
const { HEALTH_CENTER_NAME } = require('../../config/healthCenter');
const { pushStatusHistory } = require('../../models/Appointment');
const { findPosition } = require('../immunization/autoVisitPlacement');
const { nextImmunizationDay, configuredImmunizationDays } = require('../immunization/nextVisitPlan');
const { recordImmunizationConfirmation } = require('../immunization/confirmationNotice');
const { addDays, dayKeyOf } = require('../immunization/weeklyCalendar');

/** The first open position today or later, or from the day after `after`. */
const openChildPosition = ({ row, session, now, after = null }) => {
  const days = configuredImmunizationDays();
  const today = dayKeyOf(now);
  const from = after ? dayKeyOf(addDays(after, 1)) : today;
  const day = nextImmunizationDay(from > today ? from : today, days);
  return findPosition({ day, immunizationDays: days, now, excludeId: row._id, session });
};

const placeChildVisit = async (row, { session, now = new Date() }) => {
  const place = await openChildPosition({ row, session, now });
  if (!place) {
    row.schedulingIssue = 'No immunization session with an open time was found. The midwife must add provider availability or capacity.';
    await row.save({ session });
    return row;
  }
  Object.assign(row, {
    status: 'confirmed',
    assignedCategoryKey: 'immunization',
    assignedDurationMinutes: getCategory('immunization').durationMinutes,
    slotStart: place.start,
    slotEnd: place.end,
    immunizationSlotKey: place.start.toISOString(),
    scheduledProvider: place.provider,
    location: HEALTH_CENTER_NAME,
    assignedAt: now,
    approvedAt: now,
    schedulingIssue: null,
  });
  pushStatusHistory(row, 'confirmed', null, 'Time assigned automatically from the immunization schedule');
  await row.save({ session });
  await recordImmunizationConfirmation({ appointment: row, recipientId: row.resident, session });
  return row;
};

module.exports = { openChildPosition, placeChildVisit };
