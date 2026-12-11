"use strict";

// What each audience receives. Staff get the order without its retry key. A
// resident gets a short allow-list: no drafts, no care team notes, no staff
// account ids, and lab values only after a clinician reviewed them (kape,
// 2026-12-11). Reasons for discontinuing or cancelling stay with the care team;
// the resident sees the status and asks the health center.

const idOf = (value) => (value ? String(value._id ?? value) : null);

// Populated as { fullname, role } by the read service; a bare id is not shown.
const staffName = (value) => (value && typeof value === "object" && value.fullname ? value.fullname : null);

const forStaff = (order) => {
  const view = { ...order };
  delete view.requestKey;
  return view;
};

const residentPrescription = (prescription) => ({
  _id: idOf(prescription._id),
  medicalRecord: idOf(prescription.medicalRecord),
  serviceType: prescription.serviceType,
  status: prescription.status,
  prescriberName: staffName(prescription.prescriber),
  issuedAt: prescription.issuedAt ?? null,
  endedAt: prescription.endedAt ?? null,
  items: (prescription.items ?? []).map((item) => ({
    genericName: item.genericName,
    brandName: item.brandName ?? "",
    strength: item.strength ?? "",
    dose: item.dose,
    route: item.route,
    routeOther: item.routeOther ?? "",
    frequency: item.frequency,
    duration: item.duration ?? "",
    quantity: item.quantity ?? null,
    quantityUnit: item.quantityUnit ?? "",
    instructions: item.instructions ?? "",
  })),
});

const residentResult = (labRequest) => {
  if (labRequest.status !== "reviewed" || !labRequest.result) return null;
  const { summary, values, resultDate } = labRequest.result;
  return {
    summary: summary ?? "",
    values: (values ?? []).map(({ name, value, unit, referenceRange }) => ({
      name,
      value,
      unit: unit ?? "",
      referenceRange: referenceRange ?? "",
    })),
    resultDate: resultDate ?? null,
  };
};

const residentLabRequest = (labRequest) => ({
  _id: idOf(labRequest._id),
  medicalRecord: idOf(labRequest.medicalRecord),
  serviceType: labRequest.serviceType,
  status: labRequest.status,
  testName: labRequest.testName,
  instructions: labRequest.instructions ?? "",
  performingLab: labRequest.performingLab ?? "",
  requestedByName: staffName(labRequest.requestedBy),
  requestedAt: labRequest.createdAt ?? null,
  reviewedAt: labRequest.status === "reviewed" ? labRequest.reviewedAt ?? null : null,
  result: residentResult(labRequest),
});

/** Orders of one record for a resident who owns it: drafts never leave the care team. */
const forResident = ({ prescriptions = [], labRequests = [] }) => ({
  prescriptions: prescriptions.filter((item) => item.status !== "draft").map(residentPrescription),
  labRequests: labRequests.map(residentLabRequest),
});

// A draft is visible only to the doctor writing it, even among staff.
const visibleToStaff = (prescription, userId) =>
  prescription.status !== "draft" || idOf(prescription.prescriber) === String(userId ?? "");

const forStaffViewer = ({ prescriptions = [], labRequests = [] }, userId) => ({
  prescriptions: prescriptions.filter((item) => visibleToStaff(item, userId)).map(forStaff),
  labRequests: labRequests.map(forStaff),
});

module.exports = { forResident, forStaffViewer, residentPrescription, residentLabRequest, forStaff };
