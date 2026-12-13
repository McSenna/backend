"use strict";

const MedicalRecord = require("../../models/MedicalRecord");
const { PRE_CONSULTATION_STATUS } = require("../../config/preConsultation");
const { residentRecordFilter } = require("../medicalRecord/residentRecordQuery");

/**
 * Whether the signed-in resident should be reminded to fill in the form. A new
 * sign-up is asked until they answer. Any other account is asked while it has no
 * medical record of its own, which is checked on each read and never stored.
 * A baby's program record is the baby's history, so it does not count.
 */
const isPreConsultationDue = async ({ residentId, status }) => {
  if (status === PRE_CONSULTATION_STATUS.COMPLETED) return false;
  if (status === PRE_CONSULTATION_STATUS.REQUIRED) return true;

  const ownedByResident = await residentRecordFilter(residentId);
  return !(await MedicalRecord.exists({ $and: [ownedByResident, { immunizationBabyId: null }] }));
};

module.exports = { isPreConsultationDue };
