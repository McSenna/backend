'use strict';
const crypto=require('crypto');
const Appointment=require('../../models/Appointment');
const {priorityOf}=require('../../utils/priorityQueue');
const {withBookingDayLock}=require('../appointment/dayLock');
const {findEarlierBooking}=require('../appointment/bookingReplay');
const {identityFor}=require('./identity');
const {assertNoOpenAppointment}=require('../appointment/openAppointment');
const {placeWeekly}=require('./placement');
const {placeChildVisit}=require('./childPlacement');
const {escapeRegex}=require('../../utils/escapeRegex');
const {conflict}=require('../../utils/AppError');
const {dayKeyOf}=require('../immunization/weeklyCalendar');
const {notice}=require('./notice');
const OPEN=['pending','confirmed','rescheduled','processing'];
// One active request per service, and for immunization one per child, so siblings never block each other.
const sameChild=(child,babyId)=>{
 if(child)return {childName:new RegExp(`^${escapeRegex(child.name)}$`,'i'),childDateOfBirth:child.dateOfBirth};
 return babyId?{$or:[{immunizationBabyId:babyId},{requestedImmunizationBabyId:babyId}]}:{};
};
// Hashed: the key can surface in a duplicate-key error, which must not carry a child's name.
const childKey=(child,babyId)=>{
 if(child)return `:${crypto.createHash('sha256').update(`${child.name.toLowerCase()}|${child.dateOfBirth.toISOString()}`).digest('hex').slice(0,24)}`;
 return babyId?`:${babyId}`:'';
};
const commitAutomaticRequest=async({request,resident,requestKey,now,pendingOnly=null,requestedImmunizationBabyId=null,child=null})=>{
 const identity=await identityFor({resident:resident._id},null);
 return withBookingDayLock(`care:${identity.subjectKey}`,async(session)=>{
  const replay=await findEarlierBooking(resident._id,requestKey,session);
  if(replay)return {appointment:replay,replayed:true};
  if(request.categoryKey==='immunization' && requestedImmunizationBabyId){
   const assigned=await Appointment.findOne({resident:resident._id,immunizationBabyId:requestedImmunizationBabyId,status:{$in:['confirmed','rescheduled','processing']}}).session(session);
   if(assigned)return {appointment:assigned,replayed:true};
  }
  // One unfinished appointment per resident; a child's vaccine visit is not the parent's.
  if(request.categoryKey!=='immunization')await assertNoOpenAppointment({residentId:resident._id,session,now});
  if(await Appointment.exists({resident:resident._id,consultationType:request.categoryKey,...sameChild(child,requestedImmunizationBabyId),status:{$in:OPEN}}).session(session)){
   throw conflict(child||requestedImmunizationBabyId
    ?'This child already has an active appointment. Open it from your appointments to change it.'
    :'You already have an active request for this service. View it in your appointments.','DUPLICATE_BOOKING');
  }
  // The patient of an immunization visit is the child, so their age sets the priority.
  const {ageYears,group}=priorityOf(child?.dateOfBirth ?? resident.dateOfBirth,now);
  const [row]=await Appointment.create([{
   requestedImmunizationBabyId,
   resident:resident._id,consultationType:request.categoryKey,description:request.description,additionalNotes:request.additionalNotes,
   status:'pending',ageTier:group,prioritySortKey:group,ageAtSubmission:ageYears,bookingRequestKey:requestKey,
   clinicalDueOn:dayKeyOf(now),automaticReason:'resident_service_request',
   automationActiveKey:`request:${resident._id}:${request.categoryKey}${childKey(child,requestedImmunizationBabyId)}`,
   ...(child?{childName:child.name,childDateOfBirth:child.dateOfBirth}:{}),
   statusHistory:[{status:'pending',timestamp:now,changedBy:resident._id,note:'Service requested; system assigns the appointment'}],
  }],{session});
  if(pendingOnly){row.schedulingIssue=pendingOnly;await row.save({session});}
  else if(child)await placeChildVisit(row,{session,now});
  else await placeWeekly(row,{session,now});
  if(row.status==='pending')await notice(row,'appointment_queued',session,'requested');
  return {appointment:row,replayed:false};
 });
};
module.exports={commitAutomaticRequest};
