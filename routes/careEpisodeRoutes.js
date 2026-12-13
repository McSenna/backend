'use strict';
const router=require('express').Router();
const auth=require('../middleware/authMiddleware');
const role=require('../middleware/roleMiddleware');
const asyncHandler=require('../utils/asyncHandler');
const Episode=require('../models/CareEpisode');
const {assertValidObjectId}=require('../utils/objectId');
const {managePregnancy}=require('../services/automaticScheduling/episodeManagement');
router.get('/care-episodes',auth,role(['doctor','bhw','midwife','admin']),asyncHandler(async(req,res)=>{
 const kind=req.user.role==='midwife'?'prenatal':req.user.role==='doctor'?'bp':req.query.kind;
 const filter={...(kind&&['bp','prenatal'].includes(kind)?{kind}:{}),...(req.query.resident?{resident:assertValidObjectId(req.query.resident,'resident')}:{})};
 const page=Math.max(1,parseInt(req.query.page,10)||1);
 const episodes=await Episode.find(filter).sort({updatedAt:-1}).skip((page-1)*50).limit(50).populate('resident','fullname').lean();
 const appointments=await require('../models/Appointment').find({careEpisode:{$in:episodes.map(e=>e._id)},status:{$in:['pending','confirmed','rescheduled','processing']}}).select('careEpisode consultationType status clinicalDueOn prenatalMilestone slotStart slotEnd schedulingIssue schedulingDelayDays').lean();
 res.json({episodes:episodes.map(e=>({...e,nextAppointments:appointments.filter(a=>String(a.careEpisode)===String(e._id))})),page});
}));
router.patch('/care-episodes/:id',auth,role(['midwife']),asyncHandler(async(req,res)=>{
 const episode=await managePregnancy(assertValidObjectId(req.params.id,'pregnancy episode'),req.body,req.user);
 res.json({episode});
}));
module.exports=router;
