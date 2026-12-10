'use strict';
const express = require('express');
const auth = require('../middleware/authMiddleware');
const roleCheck = require('../middleware/roleMiddleware');
const asyncHandler = require('../utils/asyncHandler');
const {badRequest} = require('../utils/AppError');
const User = require('../models/User');
const registry = require('../services/immunization/registry');
const {getChecklist} = require('../services/immunization/checklistService');
const clinical = require('../services/immunization/clinicalRecords');
const daySetting = require('../services/immunization/daySetting');
const scheduleEditor = require('../services/immunization/scheduleEditor');
const {requireImmunizationSettingsAdmin,canManageImmunizationSettings} = require('../middleware/immunizationSettingsAdminMiddleware');
const {requireAppointmentAutomationAdmin} = require('../middleware/appointmentAutomationAdminMiddleware');
const router = express.Router();
const write = [auth,roleCheck(['midwife'])];
const read = [auth,roleCheck(['midwife','resident'])];
const post = (path,guards,handler) => router.post(`/immunization${path}`,...guards,asyncHandler(handler));
post('/mothers/search',write,async (req,res) => res.json({mothers:await registry.searchMothers(req.user,req.body)}));
post('/babies/search',read,async (req,res) => res.json({babies:await registry.listBabies(req.user,req.body)}));
post('/babies',write,async (req,res) => {
  const result = await registry.createBaby(req.user,req.body);
  res.status(result.created ? 201 : 200).json({baby:result.baby});
});
post('/babies/rename',write,async (req,res) => res.json({baby:await registry.renameBaby(req.user,req.body)}));
post('/babies/sex',write,async (req,res) => res.json({baby:await registry.setBabySex(req.user,req.body)}));
post('/checklist',read,async (req,res) => res.json(await getChecklist(req.user,req.body)));
post('/drafts',write,async (req,res) => {
  await require('../services/immunization/draftRecords').saveDraft(req.user,req.body);
  res.json({success:true});
});
post('/administrations',write,async (req,res) => {
  res.status(201).json({success:true,nextAppointment:await clinical.saveAdministration(req.user,req.body)});
});
post('/corrections',write,async (req,res) => {
  res.json({success:true,nextAppointment:await clinical.correctAdministration(req.user,req.body)});
});
post('/follow-up',write,async (req,res) => {
  res.json({success:true,nextAppointment:await clinical.saveFollowUp(req.user,req.body)});
});
post('/visits/doses',read,async (req,res) => res.json(await require('../services/immunization/visitLedger').getVisitLedger(req.user,req.body)));
// The midwife's guided visit screen: load one visit by appointment, then save it in one transaction.
post('/visits/context',write,async (req,res) => res.json(await require('../services/immunization/visitContext').getVisitContext(req.user,req.body)));
post('/visits/record',write,async (req,res) => {
  const result = await require('../services/immunization/visitRecording').recordImmunizationVisit(req.user,req.body);
  res.json({success:true,...result});
});
post('/visits/complete',write,async (req,res) => {
  const result = await require('../services/immunization/visitCompletion').completeImmunizationVisit(req.user,req.body);
  res.json({success:true,...result});
});
// The midwife's immunization record: load it by baby id, then save one audited edit in one transaction.
post('/records/view',write,async (req,res) => res.json(await require('../services/immunization/recordEditView').getRecordView(req.user,req.body)));
post('/records/edit',write,async (req,res) => res.json({success:true,record:await require('../services/immunization/recordEdit').saveRecordEdit(req.user,req.body)}));
// The immunization day (every signed-in app shows it) and the vaccine schedule. Only the
// designated admin saves (kape, 2026-11-28), and since the section became the appointment
// automation controller (kape, 2026-12-10) only that admin reads the schedule and the impact.
const settingsAdmin = [auth,roleCheck(['admin']),requireImmunizationSettingsAdmin];
router.get('/immunization/settings',auth,asyncHandler(async (req,res) => {
  const canEdit = req.user.role === 'admin' && canManageImmunizationSettings(req.user);
  res.json({settings:await daySetting.settingsView({withImpact:canEdit,canEdit})});
}));
router.put('/immunization/settings',...settingsAdmin,asyncHandler(async (req,res) => {
  res.json({settings:await daySetting.changeImmunizationDay({req,weekday:req.body?.weekday,revision:req.body?.revision})});
}));
router.get('/immunization/schedule',auth,roleCheck(['admin']),requireAppointmentAutomationAdmin,asyncHandler(async (req,res) => {
  res.json(await scheduleEditor.readScheduleForAdmin({canEdit:canManageImmunizationSettings(req.user)}));
}));
router.put('/immunization/schedule',...settingsAdmin,asyncHandler(async (req,res) => {
  res.json(await scheduleEditor.saveScheduleEdit({req,body:req.body}));
}));
post('/preferences',[auth,roleCheck(['resident'])],async (req,res) => {
  if (typeof req.body.enabled !== 'boolean') throw badRequest('Specify whether reminders are enabled.');
  await User.updateOne({_id:req.user.userId},{$set:{immunizationRemindersEnabled:req.body.enabled},$inc:{immunizationReminderFence:1}});
  if (!req.body.enabled) await require('../services/immunization/reminderWorker').cancelPendingForRecipient(req.user.userId);
  res.json({success:true});
});
module.exports = router;
