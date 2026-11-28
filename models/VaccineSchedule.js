'use strict';
const mongoose = require('mongoose');
const dose = new mongoose.Schema({key:{type:String,required:true},label:{type:String,required:true},slot:{type:String,required:true}},{_id:false});
// minIntervalDays: the least time after the previous dose of the same vaccine (none for single-dose vaccines).
const vaccine = new mongoose.Schema({key:String,name:String,shortName:String,disease:String,route:String,minIntervalDays:{type:Number,min:0},doses:[dose]},{_id:false});
const slot = new mongoose.Schema({key:String,label:String,days:Number,months:Number},{_id:false});
const schema = new mongoose.Schema({
  version:{type:String,required:true,unique:true,immutable:true},
  title:{type:String,required:true}, source:{type:String,required:true}, effectiveOn:{type:String,required:true},
  activationStatus:{type:String,enum:['active','pending_verification'],default:'pending_verification'},
  verificationNote:{type:String,default:''}, verifiedBy:{type:String,default:''}, verifiedOn:{type:String,default:''},
  dueWindowDays:{type:Number,min:0,required:true}, reminderDays:{type:[Number],default:[7,1,0]},
  slots:{type:[slot],required:true}, vaccines:{type:[vaccine],required:true},
  // Bumped by every admin edit (kape, 2026-11-28: edits change the schedule in place for every baby).
  revision:{type:Number,min:0,default:0}, updatedBy:{type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},
},{timestamps:true});
module.exports = mongoose.model('VaccineSchedule',schema);
