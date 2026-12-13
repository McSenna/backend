'use strict';
const Episode=require('../../models/CareEpisode');
const Appointment=require('../../models/Appointment');
const {reconcileEpisode}=require('./transitions');
const {identityFor}=require('./identity');
const {withBookingDayLock}=require('../appointment/dayLock');
const {placeWeekly}=require('./placement');
const {placeChildVisit}=require('./childPlacement');
const logger=require('../../utils/logger');
const {activateBookingPeriod}=require('../bookingWindow/activate');
const {fillMissingQueueNumbers}=require('../queueNumber/assign');
// Recovery only. It never invents an encounter or a clinical decision.
const runAutomaticScheduling=async({now=new Date()}={})=>{
 const counts={evaluated:0,failed:0};
 const attempt=async(work)=>{counts.evaluated++;try{await work();}catch(error){counts.failed++;logger.error('Automatic scheduling retry failed',{errorName:error?.name,errorCode:error?.code});}};
 await attempt(()=>activateBookingPeriod({now}));
 await attempt(()=>fillMissingQueueNumbers({now}));
 for await(const row of Episode.find({state:{$in:['monitoring','referred','open']}}).select('_id').lean().cursor()){
  await attempt(()=>reconcileEpisode(row._id,{now}));
 }
 for await(const row of Appointment.find({status:'pending',automaticReason:'resident_service_request',consultationType:{$in:['bp_checking','prenatal']}}).select('_id resident').lean().cursor()){
  await attempt(async()=>{
   const identity=await identityFor(row,null);
   await withBookingDayLock(`care:${identity.subjectKey}`,async(session)=>{
    const current=await Appointment.findById(row._id).session(session);
    if(current?.status==='pending')await placeWeekly(current,{session,now});
   });
  });
 }
 for await(const row of Appointment.find({status:'pending',automaticReason:'resident_service_request',consultationType:'immunization',childName:{$ne:null}}).select('_id resident').lean().cursor()){
  await attempt(async()=>{
   const identity=await identityFor(row,null);
   await withBookingDayLock(`care:${identity.subjectKey}`,async(session)=>{
    const current=await Appointment.findById(row._id).session(session);
    if(current?.status==='pending')await placeChildVisit(current,{session,now});
   });
  });
 }
 for await(const row of Appointment.find({status:'pending',automaticReason:'resident_service_request',consultationType:'immunization',childName:null}).select('resident requestedImmunizationBabyId').lean().cursor()){
  await attempt(async()=>{
   const identity=await identityFor(row,null);
   if(!identity.masterResidentId)return;
   const babies=await require('../../models/Baby').find({motherMasterResidentId:identity.masterResidentId,...(row.requestedImmunizationBabyId?{_id:row.requestedImmunizationBabyId}:{})}).select('_id').lean();
   if(babies.length===1)await require('../immunization/automaticAppointments').runImmunizationAppointmentSync(babies[0]._id,{now});
  });
 }
 await require('../doctorQueue/allocation').allocateQueuedRequests({route:'automatic-scheduling-recovery'});
 return counts;
};
const startAutomaticScheduling=({intervalMs=60000}={})=>{
 let running=false;
 const tick=async()=>{if(running)return;running=true;try{const counts=await runAutomaticScheduling();if(counts.evaluated)logger.info('Automatic scheduling recovery',counts);}catch(error){logger.error('Automatic scheduling recovery failed',{errorName:error?.name});}finally{running=false;}};
 void tick();const timer=setInterval(tick,intervalMs);timer.unref();return ()=>clearInterval(timer);
};
module.exports={runAutomaticScheduling,startAutomaticScheduling};
