'use strict';
const Appointment=require('../../models/Appointment');
const Episode=require('../../models/CareEpisode');
const {withBookingDayLock}=require('../appointment/dayLock');
const {dayKeyOf,positionStarts,dayStartOf}=require('../immunization/weeklyCalendar');
const {getCategory}=require('../../config/consultationCategories');
const {notice}=require('./notice');
const ACTIVE=['pending','confirmed','rescheduled'];
// Dry run is the default. No diagnoses, pregnancy episodes or completed records
// are inferred/backfilled. Each replacement is resumable and keeps the same id.
const migrateAutomaticScheduling=async({apply=false,now=new Date()}={})=>{
 const counts={incompatiblePrenatal:0,legacyBpReview:0,changed:0};
 if(apply)await Promise.all([Appointment.createIndexes(),Episode.createIndexes()]);
 for await(const row of Appointment.find({status:{$in:ACTIVE},consultationType:'prenatal',slotStart:{$gt:now}}).lean().cursor()){
  const day=dayKeyOf(row.slotStart);
  if(getCategory('prenatal').serviceWeekdays.includes(row.slotStart.getDay())&&positionStarts('prenatal',dayStartOf(day)).some(start=>start.getTime()===row.slotStart.getTime()))continue;
  counts.incompatiblePrenatal++;
  if(!apply)continue;
  await withBookingDayLock(`calendar-migration:${row._id}`,async(session)=>{
   const current=await Appointment.findOne({_id:row._id,status:{$in:ACTIVE},slotStart:row.slotStart}).session(session);
   if(!current)return;
   current.schedulingHistory.push({fromStart:current.slotStart,fromEnd:current.slotEnd,at:now,reason:'Supplied facility prenatal calendar replaces the former calendar'});
   current.clinicalDueOn=day;current.automaticReason='resident_service_request';
   current.status='pending';current.slotStart=null;current.slotEnd=null;current.immunizationSlotKey=null;current.missionSchedule=null;
   current.schedulingIssue='Awaiting automatic placement on the supplied Thursday prenatal schedule.';
   current.statusHistory.push({status:'pending',timestamp:now,note:'Calendar requirement changed; system assigns a replacement'});
   await current.save({session});await notice(current,'appointment_rescheduled',session,'facility-calendar-migration');counts.changed++;
  });
 }
 counts.legacyBpReview=await Appointment.countDocuments({source:'auto_bp_follow_up',careEpisode:{$exists:false},status:{$in:ACTIVE}});
 if(apply){
  await Appointment.updateMany({source:'auto_bp_follow_up',careEpisode:{$exists:false},status:{$in:ACTIVE}},{$set:{schedulingIssue:'Legacy reading-based follow-up. Clinician must review diagnosis and monitoring decision before any recurrence.'}});
 }
 return counts;
};
module.exports={migrateAutomaticScheduling};
