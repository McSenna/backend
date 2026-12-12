'use strict';
const { badRequest } = require('../../utils/AppError');
const { addDays } = require('../immunization/calendar');
const MILESTONES = Object.freeze([12, 20, 26, 30, 34, 36, 38, 40]);
// Explicit diagnosis terms only. Narrative or uncertain diagnoses require the
// clinician's structured confirmation, never an inference from vital signs.
const HYPERTENSION = new Set(['hypertension','high blood pressure','essential hypertension','primary hypertension','i10']);
const hasHypertensionDiagnosis = (record) =>
  HYPERTENSION.has(String(record.diagnosis ?? '').trim().toLowerCase()) || record.serviceDetails?.hypertensionDiagnosis === 'confirmed';
const qualifiesForMonitoring = (record) =>
  ['consultation','general_checkup'].includes(record.serviceType) &&
  (record.providerRole ?? record.createdByRole) === 'doctor' &&
  record.healthStatus === 'for_monitoring' &&
  hasHypertensionDiagnosis(record);

const prenatalPlan = ({ weeks, days = 0, encounterOn, completedMilestones = [] }) => {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 45 || !Number.isInteger(days) || days < 0 || days > 6) {
    throw badRequest('Confirm pregnancy age in whole weeks and 0 to 6 additional days.');
  }
  const age = weeks * 7 + days;
  const overdue = MILESTONES.filter((week) => week * 7 < age && !completedMilestones.includes(week));
  const milestone = MILESTONES.find((week) => week * 7 > age && !completedMilestones.includes(week)) ?? null;
  return { milestone, dueOn: milestone ? addDays(encounterOn, milestone * 7 - age) : null,
    review: overdue.length ? `Midwife review required: unrecorded milestones at ${overdue.join(', ')} weeks.` : null, overdue };
};

// Allowlist also refuses aliases and future scheduling fields from old or altered apps.
const rejectResidentSchedule = (payload, reschedule = false) => {
  const allowed = reschedule ? ['reason','requestKey'] :
    ['consultationType','description','additionalNotes','requestKey','immunizationBabyId','childName','childDateOfBirth','preferredProvider','isUrgent'];
  if (payload?.requestKey !== undefined) require('../appointment/bookingRequest').parseRequestKey(payload.requestKey);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || Object.keys(payload).some((key) => !allowed.includes(key))) {
    throw badRequest('Appointment dates and times are assigned automatically. Send only the service request details.');
  }
};
module.exports = { MILESTONES, prenatalPlan, hasHypertensionDiagnosis, qualifiesForMonitoring, rejectResidentSchedule };
