'use strict';
const Appointment=require('../../models/Appointment');
const Baby=require('../../models/Baby');
const {notice}=require('./notice');
// The vaccine planner owns the real appointment. A resident's earlier request
// is closed only after that appointment exists in the same transaction.
const fulfillImmunizationRequests=async(babyId,appointmentId,{session,now=new Date()}={})=>{
 const appointment=await Appointment.findById(appointmentId).session(session).lean();
 if(!appointment)return;
 await require('./identity').lockClinicalSubject(appointment,session);
 const baby=await Baby.findById(babyId).session(session).lean();if(!baby)return;
 const siblings=await Baby.countDocuments({motherMasterResidentId:baby.motherMasterResidentId}).session(session);
 // A request naming a child with no checklist is a different child, never this one.
 const match={resident:appointment.resident,consultationType:'immunization',automaticReason:'resident_service_request',status:'pending',childName:null,
   ...(siblings===1?{$or:[{requestedImmunizationBabyId:babyId},{requestedImmunizationBabyId:null}]}:{requestedImmunizationBabyId:babyId})};
 for(const row of await Appointment.find(match).session(session)){
  row.status='cancelled';row.automationActiveKey=undefined;row.supersededBy=appointment._id;
  row.cancelReason='Service request fulfilled by the assigned immunization appointment.';
  row.schedulingIssue=null;
  row.statusHistory.push({status:'cancelled',timestamp:now,note:'Request fulfilled by the existing vaccine checklist appointment'});
  await row.save({session});await notice(appointment,'appointment_confirmed',session,`request:${row._id}`);
 }
};
module.exports={fulfillImmunizationRequests};
