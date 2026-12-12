'use strict';
const Episode=require('../../models/CareEpisode');
const Appointment=require('../../models/Appointment');
const {withBookingDayLock}=require('../appointment/dayLock');
const {identityFor}=require('./identity');
const {hasHypertensionDiagnosis,qualifiesForMonitoring,prenatalPlan,MILESTONES}=require('./rules');
const {ACTIVE,cancelEpisodeNext,ensureEpisodeNext}=require('./episodeAppointments');
const {addDays}=require('../immunization/calendar');
const {dayKeyOf}=require('../immunization/weeklyCalendar');
const actorOf=(record)=>record.createdBy ?? record.provider;
const visitOn=(record)=>record.source && record.source!=='appointment' ? new Date(record.completedAt).toISOString().slice(0,10) : dayKeyOf(new Date(record.completedAt));
const history=(episode,record,now,reason)=>episode.history.push({at:now,actor:actorOf(record),record:record._id,state:episode.state,reason});

const pauseDeletedEncounter=async(record,{session,now=new Date(),actorId}={})=>{
 for(const episode of await Episode.find({latestEncounter:record._id,state:{$nin:['closed','good']}}).session(session)){
  episode.state='review';episode.clinicalDueOn=null;episode.revision++;
  episode.reviewReason='Latest clinical encounter was removed from normal views. Authorized clinical review is required.';
  episode.history.push({at:now,actor:actorId,record:record._id,state:'review',reason:episode.reviewReason});
  await cancelEpisodeNext(episode,episode.reviewReason,{session,now,actorId});
  await episode.save({session});
 }
};

// The caller locks the clinical subject before saving its record. A worker
// locks the same subject before rereading state, so a stale job cannot win
// over Good, referral, a correction or pregnancy closure.
const recordClinicalTransition=async(record,{session,now=new Date()}={})=>{
 const identity=await identityFor(record,session);
 if(!identity.subjectKey) return;
 const role=record.createdByRole ?? record.providerRole;
 const kind=record.serviceType==='prenatal'?'prenatal':'bp';
 if(kind==='prenatal'&&role!=='midwife')return;
 if(kind==='bp'&&!['doctor','bhw'].includes(role))return;
 let episode=await Episode.findOne({activeKey:`${identity.subjectKey}:${kind}`}).session(session);
 if(!episode && identity.resident)episode=await Episode.findOne({resident:identity.resident,kind,activeKey:{$type:'string'}}).session(session);
 if(!episode && identity.masterResidentId)episode=await Episode.findOne({masterResidentId:identity.masterResidentId,kind,activeKey:{$type:'string'}}).session(session);
 const on=visitOn(record);
 // An older encounter is clinical history, not a new workflow decision.
 const sameRecord=episode && String(episode.latestEncounter)===String(record._id);
 if(episode && !sameRecord && on<episode.encounterOn) return;
 const version=new Date(record.updatedAt ?? record.createdAt ?? now).toISOString();
 if(sameRecord && episode.latestRecordVersion===version) return;
 if(episode && !sameRecord && on===episode.encounterOn && episode.latestRecordCreatedAt && record.createdAt<episode.latestRecordCreatedAt)return;
 if(!episode && kind==='prenatal' && await Episode.exists({subjectKey:identity.subjectKey,kind,state:'closed'}).session(session))return;
 const qualifying=qualifiesForMonitoring({...record.toObject(),providerRole:role});
 if(kind==='bp'&&!episode&&!qualifying)return;
 // A doctor's status changes BP monitoring only on a visit about blood pressure: the
 // consultation this episode referred, or one with a hypertension diagnosis (kape, 2026-12-13).
 const referral=kind==='bp'&&episode&&record.appointment
  ? await Appointment.exists({_id:record.appointment,careEpisode:episode._id}).session(session) : null;
 const aboutBp=record.serviceType==='bp_checking'||Boolean(referral)||hasHypertensionDiagnosis(record);
 if(kind==='bp' && sameRecord && role==='doctor' && !aboutBp){
  episode.state='review';episode.clinicalDueOn=null;episode.revision++;
  episode.reviewReason='Clinician must review monitoring after correction of the qualifying diagnosis.';
  await cancelEpisodeNext(episode,'Qualifying diagnosis corrected; clinician review required',{session,now,actorId:actorOf(record),categoryKey:'bp_checking'});
  episode.latestRecordVersion=version;await episode.save({session});return episode;
 }
 if(kind==='bp'&&!aboutBp)return;
 if(!episode){
  [episode]=await Episode.create([{...identity,user:undefined,kind,activeKey:`${identity.subjectKey}:${kind}`,state:kind==='bp'?'monitoring':'open',sourceEncounter:record._id,latestEncounter:record._id}],{session});
 }
 const context={session,now,actorId:actorOf(record)};
 episode.subjectKey=identity.subjectKey;episode.activeKey=`${identity.subjectKey}:${kind}`;episode.resident=identity.resident;episode.actor=actorOf(record);episode.revision++;
 if(kind==='bp'){
  // A BHW may stop/refer an episode but cannot restart it after Good/referral.
  // After Good or a referral, only a clinician restarts weekly checks.
  const restarts=qualifying||(Boolean(referral)&&role==='doctor');
  if(!restarts&&record.healthStatus==='for_monitoring'&&episode.state!=='monitoring')return;
  if(!qualifying&&!['for_monitoring','good','needs_follow_up'].includes(record.healthStatus)){
    episode.reviewReason='BHW must record a monitoring decision after the completed BP encounter.';
    await episode.save({session});return;
  }
  const state=qualifying||record.healthStatus==='for_monitoring'?'monitoring':record.healthStatus==='good'?'good':'referred';
  // The referred doctor asking to see the patient again is not a second BHW referral.
  if(state==='referred'&&episode.state==='referred'&&role==='doctor'&&!sameRecord)return;
  if(state!==episode.state){
    episode.generation++;
    await cancelEpisodeNext(episode,state==='good'?'Monitoring stopped by staff decision':'Monitoring workflow changed by authorized staff',{...context,categoryKey:'bp_checking'});
  }
  // Continue only when the preceding BP appointment is complete. Walk-in BP
  // encounters can advance the episode when there is no incomplete held visit.
  const held=await Appointment.findOne({careEpisode:episode._id,consultationType:'bp_checking',status:{$in:ACTIVE}}).session(session);
  if(state==='monitoring'&&held&&!sameRecord){
    episode.reviewReason='An existing BP visit remains incomplete. Complete or review it before recurrence.';
    await episode.save({session});return;
  }
  episode.state=state;episode.clinicalDueOn=state==='good'?null:addDays(on,state==='monitoring'?7:0);episode.reviewReason=null;
 }else{
  episode.state='open';
  const details=record.serviceDetails ?? {};
  const weeks=details.gestationalAgeWeeks, days=details.gestationalAgeDays ?? 0;
  // Missing/invalid age never aborts historical imports; staff see the reason.
  if(!Number.isInteger(weeks)||!Number.isInteger(days)){
   episode.reviewReason='Midwife must confirm pregnancy age for the encounter.';
   await episode.save({session});return;
  }
  const visit=record.appointment?await Appointment.findById(record.appointment).session(session):null;
  const completed=visit?.prenatalMilestone ?? (days===0&&MILESTONES.includes(weeks)?weeks:null);
  episode.milestoneEvidence = (episode.milestoneEvidence ?? []).filter(entry=>String(entry.record)!==String(record._id));
  if(completed)episode.milestoneEvidence.push({record:record._id,week:completed,scheduled:Boolean(visit?.prenatalMilestone)});
  episode.completedMilestones = [...new Set(episode.milestoneEvidence.map(entry=>entry.week))];
  const plan=prenatalPlan({weeks,days,encounterOn:on,completedMilestones:episode.completedMilestones});
  episode.referenceWeeks=weeks;episode.referenceDays=days;episode.nextMilestone=plan.milestone;
  episode.clinicalDueOn=plan.dueOn;episode.reviewReason=plan.review;
  if(!plan.milestone)await cancelEpisodeNext(episode,'No further facility prenatal milestone remains',context);
 }
 episode.latestEncounter=record._id;episode.encounterOn=on;episode.latestRecordVersion=version;episode.latestRecordCreatedAt=record.createdAt;
 history(episode,record,now,kind==='bp'?'Staff monitoring decision':'Pregnancy age confirmed at completed encounter');
 await episode.save({session});
 await ensureEpisodeNext(episode,{session,now,user:identity.user});
 return episode;
};
const reconcileEpisode=async(id,{now=new Date()}={})=>{
 const snapshot=await Episode.findById(id).select('subjectKey').lean();if(!snapshot)return;
 return withBookingDayLock(`care:${snapshot.subjectKey}`,async(session)=>{
  const episode=await Episode.findById(id).session(session);if(!episode)return;
  const identity=await identityFor(episode,session);
  episode.resident=identity.resident;
  await episode.save({session});
  return ensureEpisodeNext(episode,{session,now,user:identity.user});
 });
};
module.exports={recordClinicalTransition,reconcileEpisode,visitOn,pauseDeletedEncounter};
