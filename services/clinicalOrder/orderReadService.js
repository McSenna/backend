"use strict";

// Reading the orders of one medical record. Staff read the services they may
// read (the record's rules); a resident reads only a record their account owns,
// through the same ownership rule as the record itself.

const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");
const { forbidden } = require("../../utils/AppError");
const { normalizeRole } = require("../medicalRecord/serviceOwnership");
const { ownsRecord } = require("../medicalRecord/residentRecordQuery");
const { assertMayReadOrders, orderCapabilities } = require("./orderAccess");
const { forResident, forStaffViewer } = require("./orderView");
const { loadOrderRecord } = require("./orderRecord");
const { SIGNER_FIELDS } = require("../../config/doctorNumbers");

const PERSON = "fullname role";
// The signer of a printed order also brings their License, PTR and S2 numbers (staff view only;
// the resident view keeps the name alone).

const PRESCRIPTION_POPULATE = [
  { path: "prescriber", select: SIGNER_FIELDS },
  { path: "endedBy", select: PERSON },
];

const LAB_POPULATE = [
  { path: "requestedBy", select: SIGNER_FIELDS },
  { path: "reviewedBy", select: PERSON },
  { path: "cancelledBy", select: PERSON },
  { path: "result.recordedBy", select: PERSON },
];

const readPrescriptionsOf = (filter) =>
  Prescription.find(filter).sort({ createdAt: 1 }).populate(PRESCRIPTION_POPULATE).lean();

const readLabRequestsOf = (filter) =>
  LabRequest.find(filter).sort({ createdAt: 1 }).populate(LAB_POPULATE).lean();

const ordersOfRecord = async (recordId) => {
  const [prescriptions, labRequests] = await Promise.all([
    readPrescriptionsOf({ medicalRecord: recordId }),
    readLabRequestsOf({ medicalRecord: recordId }),
  ]);
  return { prescriptions, labRequests };
};

const readRecordOrders = async (user, recordId) => {
  const record = await loadOrderRecord(recordId);

  if (normalizeRole(user) === "resident") {
    if (!(await ownsRecord(user.userId, record))) {
      throw forbidden("You do not have permission to view this medical record.");
    }
    return forResident(await ordersOfRecord(record._id));
  }

  assertMayReadOrders(user, record.serviceType);
  return {
    ...forStaffViewer(await ordersOfRecord(record._id), user.userId),
    capabilities: orderCapabilities(user, record.serviceType),
  };
};

/** One order as staff see it after a change, populated like the list. */
const readPrescriptionForStaff = async (id) => (await readPrescriptionsOf({ _id: id }))[0] ?? null;
const readLabRequestForStaff = async (id) => (await readLabRequestsOf({ _id: id }))[0] ?? null;

module.exports = {
  PRESCRIPTION_POPULATE,
  LAB_POPULATE,
  readPrescriptionsOf,
  readLabRequestsOf,
  readRecordOrders,
  readPrescriptionForStaff,
  readLabRequestForStaff,
};
