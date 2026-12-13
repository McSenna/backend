'use strict';
const mongoose=require('mongoose');
const Baby=require('../../models/Baby');
const Appointment=require('../../models/Appointment');
const {badRequest}=require('../../utils/AppError');
const {escapeRegex}=require('../../utils/escapeRegex');
const {parseChildName,parseChildBirthDate}=require('../immunization/weeklyRequest');
const {runImmunizationAppointmentSync}=require('../immunization/automaticAppointments');
const {dayKeyOf}=require('../immunization/weeklyCalendar');
const {commitAutomaticRequest}=require('./booking');

const REQUEST=Object.freeze({categoryKey:'immunization',description:'Immunization service request',additionalNotes:''});
const UNKNOWN_CHILD='Choose a child linked to your account.';

// The chosen child, or the linked record matching the typed name and birth date.
const linkedBabyId=async(resident,babyId,child)=>{
 const mother=resident.masterResidentId;
 if(babyId){
  const chosen=mother&&mongoose.isValidObjectId(babyId)?await Baby.exists({_id:babyId,motherMasterResidentId:mother}):null;
  if(!chosen)throw badRequest(UNKNOWN_CHILD);
  return chosen._id;
 }
 if(!mother)return null;
 const match=await Baby.findOne({motherMasterResidentId:mother,dateOfBirth:dayKeyOf(child.dateOfBirth),name:new RegExp(`^${escapeRegex(child.name)}$`,'i')}).select('_id').lean();
 return match?._id ?? null;
};

// A linked child follows the vaccine checklist's due dates; any other child takes the
// first open immunization position. No vaccination record, dose, interval or
// eligibility is created or changed by a resident's request.
const requestImmunization=async({resident,payload,requestKey,now})=>{
 const child=payload.immunizationBabyId?null:{name:parseChildName(payload.childName),dateOfBirth:parseChildBirthDate(payload.childDateOfBirth,now)};
 const babyId=await linkedBabyId(resident,payload.immunizationBabyId,child);
 if(!babyId)return commitAutomaticRequest({resident,requestKey,now,request:REQUEST,child});
 const outcome=await runImmunizationAppointmentSync(babyId,{now});
 if(outcome.appointment){
  const appointment=await Appointment.findById(outcome.appointment._id);
  return {appointment,replayed:true};
 }
 return commitAutomaticRequest({resident,requestKey,now,request:REQUEST,requestedImmunizationBabyId:babyId,pendingOnly:`Staff must review the existing vaccine checklist. Scheduling outcome: ${outcome.state}.`});
};
module.exports={requestImmunization};
