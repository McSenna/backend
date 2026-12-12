"use strict";

const { PRE_CONSULTATION_STATUS } = require("../../config/preConsultation");

/**
 * A persisted medical record wins over a sign-up reminder status. Record lookup
 * failures must stay failures and must never pass through this helper as zero.
 */
const isPreConsultationDue = ({ preConsultationStatus, medicalRecordCount }) =>
  preConsultationStatus !== PRE_CONSULTATION_STATUS.COMPLETED && medicalRecordCount === 0;

module.exports = { isPreConsultationDue };
