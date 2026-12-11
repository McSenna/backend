"use strict";

// Who may do what with prescriptions and laboratory requests. Built on the
// medical record rules (services/medicalRecord/serviceOwnership.js): staff read
// orders of the services they may read, and write only for services they run.
// Residents are checked against the record they own, in the read service.

const {
  PRESCRIPTION_SERVICES,
  LAB_REQUEST_SERVICES,
  PRESCRIBER_ROLES,
  LAB_ORDERING_ROLES,
  LAB_PROGRESS_ROLES,
} = require("../../config/clinicalOrders");
const { forbidden } = require("../../utils/AppError");
const { normalizeRole, ownedServiceKeys, readableServiceKeys } = require("../medicalRecord/serviceOwnership");

const idOf = (value) => String(value?._id ?? value ?? "");

const runsService = (user, serviceType) => ownedServiceKeys(user).includes(serviceType);

const mayReadOrders = (user, serviceType) =>
  normalizeRole(user) !== "resident" && readableServiceKeys(user).includes(serviceType);

const mayPrescribe = (user, serviceType) =>
  PRESCRIBER_ROLES.includes(normalizeRole(user)) &&
  PRESCRIPTION_SERVICES.includes(serviceType) &&
  runsService(user, serviceType);

const mayOrderLab = (user, serviceType) =>
  LAB_ORDERING_ROLES.includes(normalizeRole(user)) &&
  LAB_REQUEST_SERVICES.includes(serviceType) &&
  runsService(user, serviceType);

// The BHW updates requests of every service that has them; clinicians only their own services.
const mayUpdateLabProgress = (user, serviceType) => {
  const role = normalizeRole(user);
  if (!LAB_PROGRESS_ROLES.includes(role) || !LAB_REQUEST_SERVICES.includes(serviceType)) return false;
  return role === "bhw" || runsService(user, serviceType);
};

const assertMayReadOrders = (user, serviceType) => {
  if (!mayReadOrders(user, serviceType)) throw forbidden("You do not have permission to view these orders.");
};

const assertMayPrescribe = (user, serviceType) => {
  if (!mayPrescribe(user, serviceType)) {
    throw forbidden("Only the doctor may write prescriptions, for general checkup and consultation visits.");
  }
};

// A draft is the prescriber's own until it is issued.
const assertMayEditDraft = (user, prescription) => {
  assertMayPrescribe(user, prescription.serviceType);
  if (idOf(prescription.prescriber) !== idOf(user?.userId)) {
    throw forbidden("Only the doctor who started this draft may change or issue it.");
  }
};

const assertMayOrderLab = (user, serviceType) => {
  if (!mayOrderLab(user, serviceType)) {
    throw forbidden("Only the doctor or midwife who runs this service may request, cancel or review lab tests.");
  }
};

const assertMayUpdateLabProgress = (user, serviceType) => {
  if (!mayUpdateLabProgress(user, serviceType)) {
    throw forbidden("You do not have permission to update this lab request.");
  }
};

/** What the signed-in staff member may do on one record's orders; the screens show controls from it. */
const orderCapabilities = (user, serviceType) => ({
  canPrescribe: mayPrescribe(user, serviceType),
  canOrderLab: mayOrderLab(user, serviceType),
  canUpdateLab: mayUpdateLabProgress(user, serviceType),
  canReviewLab: mayOrderLab(user, serviceType),
});

module.exports = {
  mayReadOrders,
  mayPrescribe,
  mayOrderLab,
  mayUpdateLabProgress,
  assertMayReadOrders,
  assertMayPrescribe,
  assertMayEditDraft,
  assertMayOrderLab,
  assertMayUpdateLabProgress,
  orderCapabilities,
};
