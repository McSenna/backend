"use strict";

// Prescriptions and lab requests made while completing a visit (kape,
// 2026-12-11). They are read and authorized before the completion transaction
// starts and saved inside it, so a visit is never completed with half its
// orders. Prescriptions made here are issued at once; drafts start only from
// the record. Completion's own notice already tells the resident their record
// is ready, so no second notice is sent.

const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");
const { LIMITS } = require("../../config/clinicalOrders");
const { validationFailed } = require("../../utils/AppError");
const { assertMayPrescribe, assertMayOrderLab } = require("./orderAccess");
const { readPrescription } = require("./prescriptionPayload");
const { readLabRequest } = require("./labRequestPayload");
const { isPlainObject, readNested } = require("./payloadReader");
const { newPrescription } = require("./prescriptionService");
const { newLabRequest } = require("./labRequestService");

const NONE = Object.freeze({ prescriptions: [], labRequests: [] });

const listOf = (raw, key, label) => {
  const list = raw[key];
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list)) throw validationFailed(`The ${label} could not be read. Add them again.`);
  if (list.length > LIMITS.ordersPerCompletion) {
    throw validationFailed(`Add up to ${LIMITS.ordersPerCompletion} ${label} while completing. Add the rest from the record.`);
  }
  return list;
};

/** The orders in a completion request, checked against the completing user's role. */
const readCompletionOrders = (user, serviceType, raw) => {
  if (raw === undefined || raw === null) return NONE;
  if (!isPlainObject(raw)) throw validationFailed("The prescriptions and lab tests could not be read. Add them again.");

  const prescriptions = listOf(raw, "prescriptions", "prescriptions").map((entry, index) =>
    readNested(`orders.prescriptions.${index}`, () => ({ ...readPrescription(entry), requestKey: null }))
  );
  const labRequests = listOf(raw, "labRequests", "lab tests").map((entry, index) =>
    readNested(`orders.labRequests.${index}`, () => ({ ...readLabRequest(entry), requestKey: null }))
  );

  if (prescriptions.length > 0) assertMayPrescribe(user, serviceType);
  if (labRequests.length > 0) assertMayOrderLab(user, serviceType);
  return { prescriptions, labRequests };
};

const hasOrders = (orders) => orders.prescriptions.length > 0 || orders.labRequests.length > 0;

/** Saves the orders inside the completion transaction, against the record it just made. */
const insertCompletionOrders = async ({ record, user, orders, now, session }) => {
  if (!hasOrders(orders)) return { prescriptions: [], labRequests: [] };
  const [prescriptions, labRequests] = [
    orders.prescriptions.map((value) => newPrescription({ record, user, value, issue: true, now })),
    orders.labRequests.map((value) => newLabRequest({ record, user, value, now })),
  ];
  // One after the other: a transaction runs one operation at a time.
  const savedPrescriptions = prescriptions.length ? await Prescription.insertMany(prescriptions, { session }) : [];
  const savedLabRequests = labRequests.length ? await LabRequest.insertMany(labRequests, { session }) : [];
  return {
    prescriptions: savedPrescriptions.map((doc) => doc.toObject()),
    labRequests: savedLabRequests.map((doc) => doc.toObject()),
  };
};

module.exports = { readCompletionOrders, insertCompletionOrders, hasOrders, NONE };
