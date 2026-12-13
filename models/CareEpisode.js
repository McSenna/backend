'use strict';
const mongoose = require('mongoose');
const schema = new mongoose.Schema({
  subjectKey: {type:String,required:true,index:true},
  kind: {type:String,enum:['bp','prenatal'],required:true},
  // Cleared on pregnancy closure. BP retains its episode through Good/referral,
  // and can be resumed only by a later qualifying clinician encounter.
  activeKey: String,
  resident: {type:mongoose.Schema.Types.ObjectId,ref:'User',default:null},
  masterResidentId: String,
  state: {type:String,enum:['monitoring','good','referred','open','closed','review'],required:true},
  sourceEncounter: {type:mongoose.Schema.Types.ObjectId,ref:'MedicalRecord',required:true},
  latestEncounter: {type:mongoose.Schema.Types.ObjectId,ref:'MedicalRecord',required:true},
  encounterOn: String,
  latestRecordVersion: String,
  latestRecordCreatedAt: Date,
  referenceWeeks: Number,
  referenceDays: Number,
  completedMilestones: {type:[Number],default:[]},
  milestoneEvidence: {type:[new mongoose.Schema({record:{type:mongoose.Schema.Types.ObjectId,ref:'MedicalRecord'},week:Number,scheduled:Boolean},{_id:false})],default:[]},
  nextMilestone: Number,
  clinicalDueOn: String,
  reviewReason: String,
  generation: {type:Number,default:0},
  revision: {type:Number,default:0},
  actor: {type:mongoose.Schema.Types.ObjectId,ref:'User'},
  history: {type:[new mongoose.Schema({at:Date,actor:{type:mongoose.Schema.Types.ObjectId,ref:'User'},record:{type:mongoose.Schema.Types.ObjectId,ref:'MedicalRecord'},state:String,reason:String},{_id:false})],default:[]},
}, {timestamps:true});
schema.index({activeKey:1},{unique:true,partialFilterExpression:{activeKey:{$type:'string'}}});
module.exports = mongoose.model('CareEpisode',schema,'care_episodes');
