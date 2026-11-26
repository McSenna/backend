"use strict";
// Saves the midwife's immunization record editor in ONE transaction: the baby's changed fields, the
// added, changed and removed doses, and one edit-log entry with who, when, why and what changed.
// Any failure undoes all of it. Removal never deletes a dose row (kape, 2026-11-26).
const mongoose = require("mongoose");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const MedicalRecord = require("../../models/MedicalRecord");
const RecordEdit = require("../../models/ImmunizationRecordEdit");
const VaccineSchedule = require("../../models/VaccineSchedule");
const { IMMUNIZATION_LOCATION } = require("../../config/healthCenter");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { assertMidwife, motherIdentity } = require("./access");
const { targetDate, todayManila } = require("./calendar");
const { audit } = require("./clinicalRecords");
const { babyState, describeChanges, givenDoses } = require("./recordEditState");
const { applyEdit, checkEdit, readEdit } = require("./recordEditRules");
const { getRecordView, versionOf } = require("./recordEditView");
const { signedInClinician } = require("./validation");
const { loadVaccineBatchNumbers } = require("./vaccineStock");

const REASON_TEXT = {
  correcting_mistake: "Correcting a mistake",
  other_facility: "Adding a dose from another facility",
  baby_details: "Updating baby details",
  other: "Other",
};

const recordChanged = () =>
  conflict("This record changed while you were editing. Reload to see the latest, then redo your changes.", ERROR_CODES.RECORD_CHANGED);

const babyUpdate = ({ baby, before, after, user, at }) => {
  const $set = {};
  const $push = {};
  if (after.name !== before.name) {
    Object.assign($set, { name: after.name, temporaryName: false });
    $push.nameHistory = { name: before.name, actor: user.userId, at };
  }
  if (after.sex !== before.sex) {
    $set.sex = after.sex;
    $push.sexHistory = { sex: before.sex ?? null, actor: user.userId, at };
  }
  // The one path allowed to correct a birth date: audited, with every dose re-checked (kape, 2026-11-26).
  if (after.dateOfBirth !== before.dateOfBirth) $set.dateOfBirth = after.dateOfBirth;
  if (!Object.keys($set).length) return null;
  return { filter: { _id: baby._id }, update: { $set, ...(Object.keys($push).length ? { $push } : {}) } };
};

const doseValues = ({ state, saved, vaccine, slot, born, user, clinician }) => {
  const elsewhere = state.where === "elsewhere";
  const keepsSaved = saved?.state === "administered" && !saved.historical && !elsewhere;
  return {
    administeredOn: state.date,
    administeredAt: state.time,
    historical: elsewhere,
    historicalProof: elsewhere ? state.proof : undefined,
    facility: elsewhere ? state.facility : keepsSaved ? saved.facility : IMMUNIZATION_LOCATION,
    administeredBy: elsewhere ? (saved?.historical ? saved.administeredBy : "") : keepsSaved ? saved.administeredBy : clinician,
    lotNumber: state.lot,
    site: state.site,
    route: vaccine.route,
    immediateReaction: state.reaction,
    recordedBy: user.userId,
    reviewRequired: elsewhere || state.date !== targetDate(born, slot),
  };
};

const writeDose = async ({ key, state, saved, schedule, baby, user, clinician, reason, session }) => {
  const vaccine = schedule.vaccines.find((item) => item.doses.some((dose) => dose.key === key));
  const slot = schedule.slots.find((item) => item.key === vaccine.doses.find((dose) => dose.key === key).slot);
  if (!state) {
    saved.history.push(audit(user, "void", reason, saved));
    saved.set({ state: "void", reviewRequired: true, followUpOn: undefined, reason, updatedBy: user.userId, recordedBy: user.userId, workflowStatus: "completed", revision: saved.revision + 1 });
    return saved.save({ session });
  }
  const values = doseValues({ state, saved, vaccine, slot, born: baby.dateOfBirth, user, clinician });
  if (!saved) {
    const history = [audit(user, "administered", reason, null)];
    return Dose.create([{ ...values, babyId: baby._id, doseKey: key, scheduleVersion: baby.scheduleVersion, state: "administered", workflowStatus: "completed", createdBy: user.userId, updatedBy: user.userId, history }], { session });
  }
  saved.history.push(audit(user, saved.state === "administered" ? "correct" : "administered", reason, saved));
  saved.set({ ...values, state: "administered", workflowStatus: "completed", followUpOn: undefined, reason: saved.state === "administered" ? reason : undefined, updatedBy: user.userId, revision: saved.revision + 1 });
  return saved.save({ session });
};

const saveRecordEdit = async (user, body) => {
  assertMidwife(user);
  const babyId = assertValidObjectId(body.babyId, "baby");
  const edit = readEdit(body);
  const clinician = await signedInClinician(user);
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      const baby = await Baby.findById(babyId).session(session).lean();
      if (!baby) throw notFound("This baby record is unavailable. Refresh the list.");
      await motherIdentity(user, baby.motherMasterResidentId, session);
      // Every clinical write on a baby bumps this first, so two saves for one baby run one after the other.
      await Baby.updateOne({ _id: baby._id }, { $inc: { revision: 1 } }, { session });
      const stored = await Dose.find({ babyId: baby._id }).session(session);
      if (versionOf(baby, stored) !== edit.version) throw recordChanged();
      const schedule = await VaccineSchedule.findOne({ version: baby.scheduleVersion }).session(session).lean();
      if (!schedule) throw conflict("The saved schedule version is unavailable. Contact the administrator.");

      const before = { baby: babyState(baby), doses: givenDoses(stored) };
      const after = applyEdit({ schedule, before, edit });
      const { changes, diff } = describeChanges({ schedule, before, after });
      if (!changes.length) throw badRequest("Nothing changed. Make a change before saving.", ERROR_CODES.RECORD_EDIT_INVALID);
      const batchNumbers = await loadVaccineBatchNumbers(schedule.vaccines.map((vaccine) => vaccine.key), session);
      checkEdit({ schedule, before, after, edit, today: todayManila(), batchNumbers });

      const at = new Date();
      const reason = REASON_TEXT[edit.reason];
      const update = babyUpdate({ baby, before: before.baby, after: after.baby, user, at });
      if (update) await Baby.updateOne(update.filter, update.update, { session, overwriteImmutable: true, runValidators: true });
      const updatedBaby = { ...baby, ...after.baby };
      const rows = new Map(stored.map((row) => [row.doseKey, row]));
      for (const key of Object.keys(diff.after.doses)) {
        await writeDose({ key, state: after.doses[key] ?? null, saved: rows.get(key) ?? null, schedule, baby: updatedBaby, user, clinician, reason, session });
      }

      await require("./medicalRecordSummary").syncImmunizationMedicalRecord(updatedBaby, schedule, user, session);
      await require("./reminderWorker").cancelPendingForBaby(baby._id, session);
      await require("./appointmentSync").syncImmunizationAppointment(baby._id, { session, actorId: user.userId });
      const record = await MedicalRecord.findOne({ immunizationBabyId: baby._id }).select("_id").session(session).lean();
      await RecordEdit.create([{ babyId: baby._id, recordId: record?._id ?? null, at, by: user.userId, byName: clinician, reason: edit.reason, note: edit.note, changes, diff }], { session });
    });
  } catch (error) {
    if (error.code === 11000) throw recordChanged();
    throw error;
  } finally {
    await session.endSession();
  }
  return getRecordView(user, { babyId: String(babyId) });
};

module.exports = { saveRecordEdit };
