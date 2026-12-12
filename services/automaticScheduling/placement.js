'use strict';
const { getCategory } = require('../../config/consultationCategories');
const { HEALTH_CENTER_NAME } = require('../../config/healthCenter');
const { lockBookingDay } = require('../appointment/dayLock');
const { loadBookedOnDay } = require('../regularSchedule/availability');
const { slotFields } = require('../regularSchedule/booking');
const { findHolidayOn } = require('../holiday/holidayStore');
const { addDays, dayKeyOf, dayStartOf, positionStarts, endOfPosition, startOfDay } = require('../immunization/weeklyCalendar');
const { hasConflict } = require('../../utils/slotAvailability');
const { availableProviders, providerAt } = require('./providers');
const { notice } = require('./notice');

// Called only inside the subject/episode transaction. Every weekly writer also
// takes this same service-day lock; provider locks fence cross-service overlap.
const placeWeekly = async (row, {session, now = new Date(), after = null} = {}) => {
  const category = getCategory(row.consultationType);
  if (!category?.serviceWindows?.length || !category.durationMinutes || !category.serviceWeekdays?.length) {
    row.schedulingIssue = 'Staff must configure service days, hours and appointment duration.';
    await row.save({session});
    return row;
  }
  let first = dayStartOf(row.clinicalDueOn) ?? startOfDay(now);
  if (first < startOfDay(now)) first = startOfDay(now);
  let sawProvider = false;
  for (let offset=0; offset<56; offset++) {
    const day = addDays(first,offset);
    if (!category.serviceWeekdays.includes(day.getDay()) || await findHolidayOn(dayKeyOf(day),session)) continue;
    const providers = await availableProviders(row.consultationType,dayKeyOf(day),session);
    if (!providers.length) continue;
    sawProvider = true;
    await lockBookingDay(`${row.consultationType}:${dayKeyOf(day)}`,session);
    const booked = await loadBookedOnDay(row.consultationType,day,session);
    // Locks precede occupancy reads so two different services cannot reserve
    // the same provider at once. Sorted ids keep lock order stable.
    for (const provider of [...providers].sort((a,b)=>String(a._id).localeCompare(String(b._id)))) {
      await lockBookingDay(`provider:${provider._id}:${dayKeyOf(day)}`,session);
    }
    for (const start of positionStarts(row.consultationType,day)) {
      const end = endOfPosition(row.consultationType,start);
      if (start<=now || (after && start<=after) || hasConflict(booked,start,end,String(row._id))) continue;
      const provider = await providerAt(providers,start,end,session,row._id);
      if (!provider) continue;
      const old = row.slotStart;
      row.schedulingHistory.push({fromStart:old,fromEnd:row.slotEnd,toStart:start,toEnd:end,reason:"Assigned from the service calendar",at:now});
      Object.assign(row,slotFields(row.consultationType,start),{
        status:old ? 'rescheduled':'confirmed',scheduledProvider:provider,assignedAt:now,approvedAt:row.approvedAt ?? now,
        schedulingIssue:null, location:HEALTH_CENTER_NAME,
        schedulingDelayDays:Math.max(0,Math.round((day-dayStartOf(row.clinicalDueOn ?? dayKeyOf(day)))/86400000)),
      });
      row.statusHistory.push({status:row.status,timestamp:now,changedBy:null,note:old ? 'Replacement time assigned automatically':'Time assigned automatically from the service calendar'});
      await row.save({session});
      await notice(row,old ? 'appointment_rescheduled':'appointment_confirmed',session,start.toISOString(),{previousSlotStart:old});
      return row;
    }
  }
  row.schedulingIssue = sawProvider ? 'No eligible slot in the next 8 weeks after the due date. Staff must review capacity or closures.' : 'Staff must provide an active service provider and availability.';
  await row.save({session});
  return row;
};
module.exports = { placeWeekly };
