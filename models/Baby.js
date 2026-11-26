'use strict';
const mongoose = require('mongoose');
const { parseCalendarDate } = require('../utils/calendarDate');
const BABY_SEXES = ['female','male'];
const schema = new mongoose.Schema({
  motherMasterResidentId:{type:String,required:true,immutable:true,index:true},
  name:{type:String,required:true,trim:true,maxlength:120},
  // Approved by kape 2026-11-26. Absent on babies registered earlier until a midwife records it.
  sex:{type:String,enum:BABY_SEXES},
  temporaryName:{type:Boolean,default:true},
  dateOfBirth:{type:String,required:true,immutable:true,validate:value => Boolean(parseCalendarDate(value))},
  birthRecordId:{type:String,trim:true,maxlength:120,default:''},
  scheduleVersion:{type:String,required:true,immutable:true},
  createdBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',required:true},
  requestKey:{type:String,required:true,maxlength:64,immutable:true},
  revision:{type:Number,default:0},
  completedVisits:{type:[new mongoose.Schema({appointmentId:{type:mongoose.Schema.Types.ObjectId,ref:'Appointment'},recordId:{type:mongoose.Schema.Types.ObjectId,ref:'MedicalRecord'}},{_id:false})],default:[]},
  nameHistory:{type:[new mongoose.Schema({name:String,actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},at:Date},{_id:false})],default:[]},
  // The value before each change, so a corrected sex keeps its trail. Staff only.
  sexHistory:{type:[new mongoose.Schema({sex:{type:String,default:null},actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},at:Date},{_id:false})],default:[]},
  // What the last automatic booking run decided and when, so a missing visit can be explained
  // to staff and diagnosed later (2026-11-25). visitOn is the day the next doses belong to.
  autoBooking:{type:new mongoose.Schema({
    state:{type:String,enum:['scheduled','awaiting_completion','complete','unverified','no_account','parent_cancelled','full','failed']},
    visitOn:{type:String,default:null},
    checkedAt:Date,
    errorName:{type:String,default:null},
  },{_id:false}),default:null},
}, {timestamps:true});
schema.index({createdBy:1,requestKey:1},{unique:true});
// Finds the one baby a completed visit record belongs to.
schema.index({'completedVisits.recordId':1});
module.exports = mongoose.model('Baby',schema);
module.exports.BABY_SEXES = BABY_SEXES;
