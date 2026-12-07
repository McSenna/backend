"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const { badRequest } = require("../../utils/AppError");
const { dayKeyOf, dayStartOf } = require("../../services/immunization/weeklyCalendar");
const { createStaffAccount } = require("../../services/provider/staffAccountService");
const { listProviders, updateProviderProfile } = require("../../services/provider/providerDirectory");
const { readDoctorsOnDutyOptions } = require("../../services/provider/doctorOnDuty");
const { listAbsences, addAbsence, removeAbsence, awayOn } = require("../../services/provider/absenceService");

exports.createStaff = asyncHandler(async (req, res) => {
  const result = await createStaffAccount({ body: req.body, req });
  return res.status(result.status).json({ success: true, userId: result.userId, setupEmailSent: result.setupEmailSent });
});

exports.listProviders = asyncHandler(async (req, res) => {
  const result = await listProviders(req.query);
  return res.status(HTTP_STATUS.OK).json({ success: true, ...result });
});

exports.updateProviderProfile = asyncHandler(async (req, res) => {
  const provider = await updateProviderProfile({ userId: req.params.userId, body: req.body, req });
  return res.status(HTTP_STATUS.OK).json({ success: true, provider });
});

// With ?date=YYYY-MM-DD each doctor says whether they are away that day; why is never sent.
const readAwayDate = (raw) => {
  if (raw === undefined || raw === "") return null;
  const dayStart = dayStartOf(raw);
  if (!dayStart) throw badRequest("The date must be a real date, like 2026-12-25.", ERROR_CODES.VALIDATION_ERROR);
  return dayKeyOf(dayStart);
};

exports.listDoctorsOnDutyOptions = asyncHandler(async (req, res) => {
  const date = readAwayDate(req.query.date);
  const [doctors, away] = await Promise.all([readDoctorsOnDutyOptions(), date ? awayOn(date) : new Set()]);
  return res.status(HTTP_STATUS.OK).json({ success: true, doctors: doctors.map((doctor) => ({ ...doctor, away: away.has(doctor._id) })) });
});

exports.listAbsences = asyncHandler(async (req, res) => {
  const absences = await listAbsences({ userId: req.params.userId });
  return res.status(HTTP_STATUS.OK).json({ success: true, absences });
});

exports.addAbsence = asyncHandler(async (req, res) => {
  const absence = await addAbsence({ userId: req.params.userId, body: req.body, req });
  return res.status(HTTP_STATUS.CREATED).json({ success: true, absence });
});

exports.removeAbsence = asyncHandler(async (req, res) => {
  const removed = await removeAbsence({ userId: req.params.userId, absenceId: req.params.absenceId, req });
  return res.status(HTTP_STATUS.OK).json({ success: true, removed });
});
