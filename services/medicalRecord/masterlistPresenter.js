"use strict";

// Shapes Medical Records Masterlist rows and details for staff. Rows carry
// only what the table shows; medical values load with the detail view.

const { getCategory, getCategoryKeysForRole } = require("../../config/consultationCategories");
const { getCompletionForm } = require("../../config/medicalRecordFields");
const { isAppointmentSource, MEDICAL_RECORD_SOURCES } = require("../../config/medicalRecordSources");
const { calendarDate } = require("../masterList/normalize");
const { linkageOfRecord } = require("./linkageStatus");
const { normalizeRole } = require("./serviceOwnership");
const { doctorNumbersOf } = require("../../config/doctorNumbers");

const idOf = (value) => (value ? String(value._id ?? value) : null);

const personOf = (person) =>
  person && typeof person === "object" ? { _id: idOf(person), fullname: person.fullname ?? "", role: person.role ?? "" } : null;

// An appointment record names its account holder; an encoded one its master
// list identity.
const residentOf = (record, identities) => {
  if (isAppointmentSource(record.source)) {
    const account = record.resident && typeof record.resident === "object" ? record.resident : null;
    return {
      masterResidentId: null,
      fullName: account?.fullname ?? "",
      dateOfBirth: account?.dateOfBirth ? calendarDate(account.dateOfBirth) : "",
      sex: account?.gender ?? "",
      purok: "",
      hasAccount: true,
    };
  }
  return (
    identities.get(record.masterResidentId) ?? {
      masterResidentId: record.masterResidentId,
      fullName: "",
      dateOfBirth: "",
      sex: "",
      purok: "",
      hasAccount: false,
      missing: true,
    }
  );
};

// Who the record belongs to, for grouping one patient's records: the master list ID,
// or the account when it has no master list link. Null when the record has no
// resident (no account, or its master list record was removed), so it stays alone.
const patientKeyOf = (record, resident) => {
  if (resident.missing) return null;
  if (!isAppointmentSource(record.source)) return record.masterResidentId ? `msl:${record.masterResidentId}` : null;
  const account = record.resident && typeof record.resident === "object" ? record.resident : null;
  if (account?.masterResidentId) return `msl:${account.masterResidentId}`;
  return account?._id ? `acct:${idOf(account)}` : null;
};

const providerLabel = (record) => record.provider?.fullname || record.providerName || "";

const toMasterlistRow = (record, { identities, linkage }) => {
  const resident = residentOf(record, identities);
  return {
    _id: idOf(record),
    source: record.source || MEDICAL_RECORD_SOURCES.APPOINTMENT,
    serviceType: record.serviceType,
    serviceLabel: getCategory(record.serviceType)?.label ?? record.serviceType,
    visitDate: record.completedAt,
    providerName: providerLabel(record),
    providerRole: record.providerRole ?? record.provider?.role ?? null,
    resident,
    patientKey: patientKeyOf(record, resident),
    linkage: linkageOfRecord(record, linkage),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    createdById: idOf(record.createdBy),
    providerId: idOf(record.provider),
    recordStatus: record.recordStatus,
    workflowStatus: record.workflowStatus,
    immunizationProgress: record.immunizationProgress,
    baby: record.immunizationBabyId?.name ? {_id:idOf(record.immunizationBabyId),name:record.immunizationBabyId.name,dateOfBirth:record.immunizationBabyId.dateOfBirth} : null,
  };
};

// Clinical staff edit records they encoded while their role still runs that
// service. Administrators have read-only access, including to legacy records.
const canEdit = (record, user) => {
  if (isAppointmentSource(record.source) || record.immunizationBabyId) return false;
  const role = normalizeRole(user);
  if (!["doctor", "midwife", "bhw"].includes(role)) return false;
  if (record.serviceType === "immunization" && role !== "midwife") return false;
  return idOf(record.createdBy) === String(user?.userId) && getCategoryKeysForRole(role).includes(record.serviceType);
};

const toRevision = (revision) => ({
  editedBy: personOf(revision.editedBy),
  editedByRole: revision.editedByRole,
  editedAt: revision.editedAt,
  reason: revision.reason,
  changes: (revision.changes ?? []).map((change) => ({ field: change.field, previous: change.previous ?? null })),
});

const providerNumbersOf = (record) => {
  const provider = record.provider && typeof record.provider === "object" ? record.provider : null;
  const role = record.providerRole ?? provider?.role ?? null;
  return role === "doctor" && provider ? doctorNumbersOf(provider) : null;
};

const toMasterlistDetail = (record, context, user) => {
  const { requestKey, revisions, createdBy, updatedBy, ...rest } = record;
  return {
    ...toMasterlistRow(record, context),
    record: { ...rest, _id: idOf(record), source: record.source || MEDICAL_RECORD_SOURCES.APPOINTMENT },
    form: getCompletionForm(record.serviceType),
    audit: {
      createdBy: personOf(createdBy) ?? personOf(record.provider),
      createdByRole: record.createdByRole ?? record.providerRole ?? null,
      createdAt: record.createdAt,
      updatedBy: personOf(updatedBy),
      updatedByRole: record.updatedByRole ?? null,
      updatedAt: record.updatedAt,
      duplicateAcknowledged: Boolean(record.duplicateAcknowledged),
    },
    revisions: (revisions ?? []).map(toRevision).reverse(),
    // The signing doctor's License, PTR and S2 for the printed summary; null for any other provider.
    providerNumbers: providerNumbersOf(record),
    editable: canEdit(record, user),
  };
};

module.exports = { toMasterlistRow, toMasterlistDetail, canEdit };
