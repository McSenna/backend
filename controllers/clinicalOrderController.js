"use strict";

// HTTP layer for prescriptions and lab requests. Services check the role,
// status and input; this file logs each change and returns the staff view.

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const prescriptions = require("../services/clinicalOrder/prescriptionService");
const labRequests = require("../services/clinicalOrder/labRequestService");
const { readRecordOrders, readPrescriptionForStaff, readLabRequestForStaff } = require("../services/clinicalOrder/orderReadService");
const { searchLabRequests } = require("../services/clinicalOrder/labWorklist");
const { logOrderAction } = require("../services/clinicalOrder/orderAudit");
const { forStaff } = require("../services/clinicalOrder/orderView");

const sendPrescription = async (res, saved, message, status = HTTP_STATUS.OK) =>
  res.status(status).json({ success: true, message, prescription: forStaff(await readPrescriptionForStaff(saved._id)) });

const sendLabRequest = async (res, saved, message, status = HTTP_STATUS.OK) =>
  res.status(status).json({ success: true, message, labRequest: forStaff(await readLabRequestForStaff(saved._id)) });

exports.getRecordOrders = asyncHandler(async (req, res) => {
  const orders = await readRecordOrders(req.user, req.params.id);
  res.json({ success: true, ...orders });
});

exports.createPrescription = asyncHandler(async (req, res) => {
  const issue = req.body?.issue === true;
  const { prescription, created } = await prescriptions.createPrescription({
    user: req.user,
    recordId: req.body?.medicalRecordId,
    body: req.body,
    issue,
  });
  if (created) logOrderAction(req, issue ? "PRESCRIPTION_ISSUED" : "PRESCRIPTION_CREATED", prescription);
  const message = prescription.status === "draft" ? "Prescription draft saved." : "Prescription issued.";
  return sendPrescription(res, prescription, message, created ? HTTP_STATUS.CREATED : HTTP_STATUS.OK);
});

exports.updatePrescription = asyncHandler(async (req, res) => {
  const updated = await prescriptions.updateDraft({ user: req.user, id: req.params.id, body: req.body });
  logOrderAction(req, "PRESCRIPTION_UPDATED", updated);
  return sendPrescription(res, updated, "Prescription draft saved.");
});

exports.issuePrescription = asyncHandler(async (req, res) => {
  const updated = await prescriptions.issuePrescription({ user: req.user, id: req.params.id });
  logOrderAction(req, "PRESCRIPTION_ISSUED", updated);
  return sendPrescription(res, updated, "Prescription issued.");
});

exports.discontinuePrescription = asyncHandler(async (req, res) => {
  const updated = await prescriptions.endPrescription({ user: req.user, id: req.params.id, body: req.body, status: "discontinued" });
  logOrderAction(req, "PRESCRIPTION_DISCONTINUED", updated);
  return sendPrescription(res, updated, "Prescription discontinued.");
});

exports.completePrescription = asyncHandler(async (req, res) => {
  const updated = await prescriptions.endPrescription({ user: req.user, id: req.params.id, body: req.body, status: "completed" });
  logOrderAction(req, "PRESCRIPTION_COMPLETED", updated);
  return sendPrescription(res, updated, "Prescription marked completed.");
});

exports.discardPrescription = asyncHandler(async (req, res) => {
  const removed = await prescriptions.discardDraft({ user: req.user, id: req.params.id });
  logOrderAction(req, "PRESCRIPTION_DRAFT_DISCARDED", removed);
  res.json({ success: true, message: "Prescription draft discarded.", id: String(removed._id) });
});

exports.createLabRequest = asyncHandler(async (req, res) => {
  const { labRequest, created } = await labRequests.createLabRequest({
    user: req.user,
    recordId: req.body?.medicalRecordId,
    body: req.body,
  });
  if (created) logOrderAction(req, "LAB_REQUEST_CREATED", labRequest);
  return sendLabRequest(res, labRequest, "Lab test requested.", created ? HTTP_STATUS.CREATED : HTTP_STATUS.OK);
});

exports.searchLabRequests = asyncHandler(async (req, res) => {
  res.json({ success: true, ...(await searchLabRequests(req.user, req.body ?? {})) });
});

exports.recordLabProgress = asyncHandler(async (req, res) => {
  const updated = await labRequests.recordProgress({ user: req.user, id: req.params.id, body: req.body });
  logOrderAction(req, "LAB_REQUEST_PROGRESSED", updated);
  return sendLabRequest(res, updated, "Lab request updated.");
});

exports.recordLabResult = asyncHandler(async (req, res) => {
  const updated = await labRequests.recordResult({ user: req.user, id: req.params.id, body: req.body });
  logOrderAction(req, "LAB_RESULT_RECORDED", updated);
  return sendLabRequest(res, updated, "Lab result saved.");
});

exports.reviewLabResult = asyncHandler(async (req, res) => {
  const updated = await labRequests.reviewResult({ user: req.user, id: req.params.id, body: req.body });
  logOrderAction(req, "LAB_RESULT_REVIEWED", updated);
  return sendLabRequest(res, updated, "Lab result marked reviewed.");
});

exports.cancelLabRequest = asyncHandler(async (req, res) => {
  const updated = await labRequests.cancelLabRequest({ user: req.user, id: req.params.id, body: req.body });
  logOrderAction(req, "LAB_REQUEST_CANCELLED", updated);
  return sendLabRequest(res, updated, "Lab request cancelled.");
});
