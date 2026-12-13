'use strict';
const Appointment = require('../../models/Appointment');
const { priorityOf } = require('../../utils/priorityQueue');
const { placeWeekly } = require('./placement');
const { notice } = require('./notice');
const { lockAndFindOpenAppointment } = require('../appointment/openAppointment');
const ACTIVE = ['pending','confirmed','rescheduled','processing'];
const cancelEpisodeNext = async (episode, reason, {session,now,actorId,categoryKey=null}) => {
  for (const row of await Appointment.find({careEpisode:episode._id,...(categoryKey?{consultationType:categoryKey}:{}),status:{$in:['pending','confirmed','rescheduled']},source:{$in:['auto_bp_follow_up','auto_prenatal','auto_referral']}}).session(session)) {
    row.schedulingHistory.push({fromStart:row.slotStart,fromEnd:row.slotEnd,reason,actor:actorId,at:now});
    row.status='cancelled';row.cancelReason=reason;row.automationActiveKey=undefined;row.immunizationSlotKey=null;
    // A later correction may need this visit again, so only a person's cancellation stays final.
    row.automationEventKey=undefined;
    row.statusHistory.push({status:'cancelled',timestamp:now,changedBy:actorId,note:reason});
    await row.save({session});await notice(row,'appointment_cancelled',session,episode.revision,{previousSlotStart:row.slotStart});
  }
};
const ensureEpisodeNext = async (episode, {session,now,user}) => {
  if (!episode.resident || !user || !['approved','active'].includes(user.status)) {
    episode.reviewReason='Staff must link an active resident account before appointment assignment.';
    await episode.save({session});return null;
  }
  if (episode.state==='closed' || episode.state==='good' || episode.state==='review' || !episode.clinicalDueOn) return null;
  const category = episode.kind==='prenatal' ? 'prenatal' : episode.state==='referred' ? 'consultation':'bp_checking';
  const activeKey=`episode:${episode._id}:${category}`;
  const active = await Appointment.findOne({automationActiveKey:activeKey}).session(session);
  if (active) {
    if (active.slotStart && active.slotEnd<=now && active.status!=='pending') {
      episode.reviewReason='Preceding visit is missed or incomplete. Staff review required; recurrence is paused.';
      await episode.save({session});
    } else if (category!=='consultation' && active.status!=='processing' && active.clinicalDueOn!==episode.clinicalDueOn) {
      active.clinicalDueOn=episode.clinicalDueOn;active.prenatalMilestone=episode.nextMilestone;active.sourceEncounter=episode.latestEncounter;
      const placed=await placeWeekly(active,{session,now});
      if(placed.schedulingIssue){
        placed.status='pending';placed.slotStart=null;placed.slotEnd=null;placed.immunizationSlotKey=null;
        await placed.save({session});await notice(placed,'appointment_rescheduled',session,`pending:${episode.revision}`);
      }
    } else if (active.status==='pending' && category!=='consultation') await placeWeekly(active,{session,now});
    return active;
  }
  // A requested or legacy visit may predate episode tracking. Preserve it and
  // ask staff to reconcile it instead of silently booking a second visit.
  const held = await Appointment.findOne({resident:episode.resident,consultationType:category,status:{$in:ACTIVE},careEpisode:{$ne:episode._id}}).session(session);
  if (held) {
    episode.reviewReason='An existing service visit remains active. Staff must reconcile it before another visit is generated.';
    await episode.save({session});return held;
  }
  const eventKey=`${episode._id}:${episode.latestEncounter}:${episode.generation}:${category}`;
  // A cancellation, decline or completion is never undone by a sweep/replay.
  const earlier = await Appointment.findOne({automationEventKey:eventKey}).select('status').session(session);
  if (earlier) {
    if (['cancelled','declined'].includes(earlier.status)) {
      episode.reviewReason='The assigned follow-up visit was cancelled or declined. Staff review required.';
      await episode.save({session});
    }
    return null;
  }
  // One unfinished appointment per resident: a later sweep books this once the other is closed.
  if (await lockAndFindOpenAppointment(episode.resident, session)) return null;
  const {ageYears,group}=priorityOf(user.dateOfBirth,now);
  const [row]=await Appointment.create([{
    resident:episode.resident, consultationType:category,careEpisode:episode._id,sourceEncounter:episode.latestEncounter,
    source:episode.kind==='prenatal' ? 'auto_prenatal':category==='consultation' ? 'auto_referral':'auto_bp_follow_up',
    clinicalDueOn:episode.clinicalDueOn,prenatalMilestone:episode.nextMilestone,
    automationActiveKey:activeKey,automationEventKey:eventKey,
    automaticReason:episode.kind==='prenatal' ? 'prenatal_milestone':category==='consultation' ? 'bhw_referral':'weekly_bp_monitoring',
    status:'pending',ageTier:group,prioritySortKey:group,ageAtSubmission:ageYears,
    schedulingIssue:category==='consultation' ? 'Waiting for a configured consultation mission with available capacity.':null,
    statusHistory:[{status:'pending',timestamp:now,changedBy:episode.actor,note:'Requested by the clinical episode workflow'}],
  }],{session});
  if (category!=='consultation') await placeWeekly(row,{session,now});
  else await notice(row,'appointment_queued',session,eventKey);
  return row;
};
module.exports={ACTIVE,cancelEpisodeNext,ensureEpisodeNext};
