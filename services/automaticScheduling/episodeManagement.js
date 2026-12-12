'use strict';
const Episode=require('../../models/CareEpisode');
const {withBookingDayLock}=require('../appointment/dayLock');
const {identityFor}=require('./identity');
const {prenatalPlan}=require('./rules');
const {cancelEpisodeNext,ensureEpisodeNext}=require('./episodeAppointments');
const {badRequest,notFound,forbidden,conflict}=require('../../utils/AppError');
const {dayKeyOf}=require('../immunization/weeklyCalendar');
const managePregnancy=async(id,body,user,{now=new Date()}={})=>{
 if(user.role!=='midwife')throw forbidden('Only a midwife may manage pregnancy episodes.');
 const snapshot=await Episode.findById(id).lean();if(!snapshot)throw notFound('Pregnancy episode not found.');
 if(snapshot.kind!=='prenatal')throw badRequest('Choose a pregnancy episode.');
 if(!['correct_age','close','new_pregnancy'].includes(body.action) || typeof body.reason!=='string'||!body.reason.trim())throw badRequest('Choose an action and record the reason.');
 if(Object.keys(body).some(key=>!['action','reason','weeks','days','revision'].includes(key)))throw badRequest('Send only the pregnancy action, age, revision and reason.');
 return withBookingDayLock(`care:${snapshot.subjectKey}`,async(session)=>{
  let episode=await Episode.findById(id).session(session);
  if(body.revision!==episode.revision)throw conflict('This pregnancy episode changed. Reload before saving.');
  if(body.action==='new_pregnancy'){
   if(episode.state!=='closed')throw conflict('Close the previous pregnancy episode before opening another.');
   if(await Episode.exists({activeKey:`${episode.subjectKey}:prenatal`}).session(session))throw conflict('An active pregnancy episode already exists.');
   [episode]=await Episode.create([{subjectKey:episode.subjectKey,masterResidentId:episode.masterResidentId,resident:episode.resident,kind:'prenatal',state:'open',activeKey:`${episode.subjectKey}:prenatal`,sourceEncounter:episode.latestEncounter,latestEncounter:episode.latestEncounter,encounterOn:dayKeyOf(now),reviewReason:'Midwife must record pregnancy age at the next completed prenatal encounter.'}],{session});
  }else{
   if(episode.state==='closed')throw conflict('This pregnancy episode is closed.');
   episode.revision++;episode.actor=user.userId;
   if(body.action==='close'){
    episode.state='closed';episode.activeKey=undefined;episode.clinicalDueOn=null;
    await cancelEpisodeNext(episode,'Pregnancy episode closed by midwife',{session,now,actorId:user.userId});
   }else{
    episode.milestoneEvidence=(episode.milestoneEvidence ?? []).filter(entry=>entry.scheduled || String(entry.record)!==String(episode.latestEncounter));
    if(require('./rules').MILESTONES.includes(body.weeks) && !(body.days ?? 0))episode.milestoneEvidence.push({record:episode.latestEncounter,week:body.weeks,scheduled:false});
    episode.completedMilestones=[...new Set(episode.milestoneEvidence.map(entry=>entry.week))];
    const plan=prenatalPlan({weeks:body.weeks,days:body.days??0,encounterOn:episode.encounterOn,completedMilestones:episode.completedMilestones});
    episode.referenceWeeks=body.weeks;episode.referenceDays=body.days??0;episode.nextMilestone=plan.milestone;episode.clinicalDueOn=plan.dueOn;episode.reviewReason=plan.review;
    if(!plan.milestone)await cancelEpisodeNext(episode,'No facility milestone remains after corrected pregnancy age',{session,now,actorId:user.userId});
   }
  }
  episode.history.push({at:now,actor:user.userId,state:episode.state,reason:body.reason.trim().slice(0,500)});
  await episode.save({session});
  if(body.action==='correct_age'){
   const identity=await identityFor(episode,session);await ensureEpisodeNext(episode,{session,now,user:identity.user});
  }
  return episode;
 });
};
module.exports={managePregnancy};
