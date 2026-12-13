'use strict';
const Appointment=require('../../models/Appointment');
const Baby=require('../../models/Baby');
const {withBookingDayLock}=require('../appointment/dayLock');
const {assertOwnership,assertStatusAllows,RESCHEDULABLE_STATUSES}=require('../residentAppointment/shared');
const {identityFor}=require('./identity');
const {placeWeekly}=require('./placement');
const {notice}=require('./notice');
const {conflict}=require('../../utils/AppError');
const {addDays,dayKeyOf,dayStartOf}=require('../immunization/weeklyCalendar');
const {openChildPosition}=require('./childPlacement');
// A replacement is another day, not a later time on the day the resident cannot make.
const endOfDay=(instant)=>new Date(dayStartOf(dayKeyOf(addDays(instant,1))).getTime()-1);

const automaticallyReschedule=async({appointment,residentId,actorRole,reason='',requestKey,now=new Date()})=>{
 const identity=await identityFor({resident:appointment.resident},null);
 let changed=false,previousSlotStart=null;
 const updated=await withBookingDayLock(`care:${identity.subjectKey}`,async(session)=>{
  changed=false;
  if(appointment.immunizationBabyId)await Baby.updateOne({_id:appointment.immunizationBabyId},{$inc:{revision:1}},{session});
  const row=await Appointment.findById(appointment._id).session(session);
  assertOwnership(row,residentId,actorRole,'reschedule');
  if(requestKey && row.statusHistory.some(entry=>entry.note===`Automatic replacement request ${requestKey}`))return row;
  assertStatusAllows(row,RESCHEDULABLE_STATUSES,'rescheduled');
  const old=row.slotStart;previousSlotStart=old;
  const oldEnd=row.slotEnd;
  if(row.consultationType==='immunization'){
   if(row.immunizationBabyId)await require('../immunization/appointmentAccess').assertAppointmentLink(row,session);
   else if(!row.childName)throw conflict('The midwife must link this appointment to a child before it can be moved.');
   const place=await openChildPosition({row,session,now,after:old ?? now});
   if(!place)throw conflict('No eligible replacement session is available. Contact the midwife for review.');
   row.scheduledProvider=place.provider;row.slotStart=place.start;row.slotEnd=place.end;row.immunizationSlotKey=place.start.toISOString();row.status='rescheduled';
   row.assignedAt=now;await notice(row,'appointment_rescheduled',session,place.start.toISOString(),{previousSlotStart:old});
  }else if(['bp_checking','prenatal'].includes(row.consultationType)){
   await placeWeekly(row,{session,now,after:old?endOfDay(old):null});
   if(row.schedulingIssue)throw conflict(row.schedulingIssue);
  }else if(row.source==='doctor_follow_up'){
   // A follow-up keeps being a dated visit: the next day with room, never the queue.
   await require('../followUp/change').moveFollowUp({row,after:old,session,now});
  }else{
   if(row.source==='staff_booked')row.source=null;
   row.status='pending';row.slotStart=null;row.slotEnd=null;row.missionSchedule=null;row.scheduledProvider=null;
   row.schedulingNotBeforeOn=old?dayKeyOf(addDays(old,1)):dayKeyOf(now);
   row.schedulingIssue='Waiting for the next available consultation mission.';
   await notice(row,'appointment_rescheduled',session,requestKey ?? now.toISOString(),{previousSlotStart:old});
  }
  row.schedulingHistory.push({fromStart:old,fromEnd:oldEnd,toStart:row.slotStart,toEnd:row.slotEnd,reason:'Resident requested automatic replacement',actor:residentId,at:now});
  row.statusHistory.push({status:row.status,timestamp:now,changedBy:residentId,note:requestKey?`Automatic replacement request ${requestKey}`:'Replacement requested; system assigns the time'});
  if(reason)row.statusHistory.push({status:row.status,timestamp:now,changedBy:residentId,note:String(reason).slice(0,300)});
  await row.save({session});changed=true;return row;
 });
 await require('../doctorQueue/allocation').allocateQueuedRequests({route:'automatic-reschedule',quietId:updated._id});
 if(changed)void require('../residentAppointment/changeEmail').emailRescheduled({appointmentId:updated._id,previousSlotStart,actorId:residentId});
 return {appointment:await Appointment.findById(updated._id).lean()};
};
module.exports={automaticallyReschedule};
