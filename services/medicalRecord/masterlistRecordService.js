"use strict";

// Writes encoded medical records: paper records from before MaslogCare,
// walk-ins and mission visits. A record is tied to a master list identity, so
// it exists whether or not that resident has an account yet. Records are never
// deleted here; edits keep the earlier values as a revision.

const MedicalRecord = require("../../models/MedicalRecord");
const { findIdentity } = require("../masterList/medicalIdentityLookup");
const { badRequest, conflict, forbidden } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { isAppointmentSource } = require("../../config/medicalRecordSources");
const { readNewRecord, readRecordEdit } = require("./masterlistPayload");
const { findPossibleDuplicates, possibleDuplicateError } = require("./duplicateCheck");
const { assertMayEncode, assertMayWriteRecords, normalizeRole, ownedServiceKeys } = require("./serviceOwnership");
const { canEdit } = require("./masterlistPresenter");
const { loadScopedRecord } = require("./masterlistReadService");

const actorOf = (user) => ({ userId: user.userId, role: normalizeRole(user) });

const findReplay = (userId, requestKey) =>
  requestKey ? MedicalRecord.findOne({ createdBy: userId, requestKey }).withDeleted().select("_id deletedAt").lean() : null;

const replayResult = (record) => {
  if (record.deletedAt) throw conflict("This request belongs to a deleted medical record. Start a new entry if needed.");
  return { recordId: String(record._id), created: false, duplicateConfirmed: false };
};

const assertUsableIdentity = async (masterResidentId, visitDate) => {
  const identity = await findIdentity(masterResidentId);
  if (!identity || !identity.isActive) {
    throw badRequest("Choose an active resident from the master list.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (identity.dateOfBirth && visitDate.toISOString().slice(0, 10) < identity.dateOfBirth) {
    throw badRequest("The visit date is before this resident's birth date.", ERROR_CODES.VALIDATION_ERROR);
  }
  return identity;
};

const isRequestKeyCollision = (error) => error?.code === 11000 && Boolean(error?.keyPattern?.requestKey);

// Returns { recordId, created, duplicateConfirmed }. A retry with the same
// request key returns the first record instead of saving a second one.
const createEncodedRecord = async (user, body = {}) => {
  const actor = actorOf(user);
  assertMayEncode(user, typeof body.serviceType === "string" ? body.serviceType.trim() : "");
  if (String(body.serviceType).trim() === "immunization") throw badRequest("Select the mother and baby in the immunization checklist to record a vaccine dose.");
  const input = readNewRecord(body);

  const replay = await findReplay(actor.userId, input.requestKey);
  if (replay) return replayResult(replay);

  await assertUsableIdentity(input.masterResidentId, input.fields.completedAt);

  const duplicates = await findPossibleDuplicates({
    masterResidentId: input.masterResidentId,
    serviceType: input.serviceType,
    visitDate: input.fields.completedAt,
  });
  if (duplicates.length > 0 && !input.confirmDuplicate) throw possibleDuplicateError(duplicates);

  try {
    const identity = await require("../automaticScheduling/identity").identityFor({ masterResidentId: input.masterResidentId }, null);
    const record = await require("../appointment/dayLock").withBookingDayLock(`care:${identity.subjectKey}`, async (session) => {
    const [record] = await MedicalRecord.create([{
      ...input.fields,
      masterResidentId: input.masterResidentId,
      serviceType: input.serviceType,
      source: input.source,
      createdBy: actor.userId,
      createdByRole: actor.role,
      updatedBy: actor.userId,
      updatedByRole: actor.role,
      duplicateAcknowledged: duplicates.length > 0,
      requestKey: input.requestKey,
    }], { session });
    await require("../automaticScheduling/transitions").recordClinicalTransition(record, { session });
    return record;
    });
    return { recordId: String(record._id), created: true, duplicateConfirmed: duplicates.length > 0 };
  } catch (error) {
    if (!isRequestKeyCollision(error)) throw error;
    const first = await findReplay(actor.userId, input.requestKey);
    return replayResult(first);
  }
};

// followUpRequired is left out: it follows healthStatus, whose change is logged.
const EDITABLE_TOP_LEVEL = Object.freeze([
  "completedAt",
  "providerName",
  "providerRole",
  "visitReason",
  "assessment",
  "findings",
  "diagnosis",
  "recommendations",
  "notes",
  "healthStatus",
  "followUpDate",
]);

const comparable = (value) => (value instanceof Date ? value.toISOString() : value ?? null);
const same = (a, b) => JSON.stringify(comparable(a)) === JSON.stringify(comparable(b));

const changesBetween = (record, fields) => {
  const topLevel = EDITABLE_TOP_LEVEL.filter((key) => !same(record[key], fields[key])).map((key) => ({
    field: key,
    previous: comparable(record[key]),
  }));
  const before = record.serviceDetails ?? {};
  const after = fields.serviceDetails ?? {};
  const detailKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  const details = detailKeys
    .filter((key) => !same(before[key], after[key]))
    .map((key) => ({ field: `serviceDetails.${key}`, previous: comparable(before[key]) }));
  return [...topLevel, ...details];
};

// Returns { recordId, changedFields }. Nothing is written when nothing changed.
const updateEncodedRecord = async (user, id, body = {}) => {
  assertMayWriteRecords(user);
  const actor = actorOf(user);
  const scoped = await loadScopedRecord(user, id, ownedServiceKeys);
  if (isAppointmentSource(scoped.source)) {
    throw conflict("Records from completed appointments cannot be edited here.", ERROR_CODES.CONFLICT);
  }
  if (scoped.immunizationBabyId) {
    throw forbidden("Update this baby's doses in the immunization checklist. Corrections require a reason.");
  }
  if (!canEdit(scoped, user)) {
    throw forbidden("Only the clinical staff member who encoded this record can edit it.");
  }

  const { fields, reason } = readRecordEdit(body, scoped.serviceType);
  await assertUsableIdentity(scoped.masterResidentId, fields.completedAt);

  const record = await MedicalRecord.findById(scoped._id);
  if (!record || record.updatedAt?.getTime() !== new Date(scoped.updatedAt).getTime()) throw conflict("This medical record has changed. Reload before editing it.");
  const changes = changesBetween(record.toObject(), fields);
  if (changes.length === 0) return { recordId: String(record._id), changedFields: [] };

  const revision = { editedBy: actor.userId, editedByRole: actor.role, editedAt: new Date(), reason, changes };
  record.set(fields);
  record.updatedBy = actor.userId;
  record.updatedByRole = actor.role;
  record.revisions.push(revision);
  // Conditional validators use the document's source; query validators cannot
  // distinguish an encoded record from an appointment when source is unchanged.
  await record.validate();
  const identity = await require("../automaticScheduling/identity").identityFor(record, null);
  await require("../appointment/dayLock").withBookingDayLock(`care:${identity.subjectKey}`, async (session) => {
    const saved = await MedicalRecord.findOneAndUpdate(
      { _id: record._id, updatedAt: scoped.updatedAt },
      { $set: { ...fields, updatedBy: actor.userId, updatedByRole: actor.role }, $push: { revisions: revision } },
      { returnDocument: "after", session }
    );
    if (!saved) throw conflict("This medical record has changed. Reload before editing it.");
    await require("../automaticScheduling/transitions").recordClinicalTransition(saved, { session });
  });
  return { recordId: String(record._id), changedFields: changes.map((change) => change.field) };
};

module.exports = { createEncodedRecord, updateEncodedRecord };
