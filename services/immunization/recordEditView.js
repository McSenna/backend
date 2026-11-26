"use strict";
// Everything the midwife's immunization record (View and Edit) needs for one baby, found by the
// baby's unique id only (kape, 2026-11-26). The mother is the one the baby record names.
const crypto = require("crypto");
const Appointment = require("../../models/Appointment");
const { COMPLETABLE_STATUSES } = require("../../models/Appointment");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const RecordEdit = require("../../models/ImmunizationRecordEdit");
const visitConfig = require("../../config/immunizationVisit");
const editConfig = require("../../config/immunizationRecordEdit");
const { getCategory } = require("../../config/consultationCategories");
const { notFound } = require("../../utils/AppError");
const { assertValidObjectId } = require("../../utils/objectId");
const { identitiesByIds } = require("../masterList/medicalIdentityLookup");
const { assertMidwife } = require("./access");
const { todayManila } = require("./calendar");
const { getChecklist } = require("./checklistService");
const { loadVaccineBatchNumbers } = require("./vaccineStock");

/**
 * Changes whenever the baby's editable fields or any of its dose rows change, and not when a
 * reminder or booking run touches the baby. A save sent with an older token gets a 409.
 */
const versionOf = (baby, doseRows) => {
  const doses = doseRows
    .map((row) => [row.doseKey, row.state, row.revision ?? 0, new Date(row.updatedAt ?? 0).toISOString()])
    .sort((a, b) => a[0].localeCompare(b[0]));
  const content = JSON.stringify([baby.name, baby.sex ?? null, baby.dateOfBirth, doses]);
  return crypto.createHash("sha256").update(content).digest("hex").slice(0, 32);
};

const presentDose = (row) => ({
  doseKey: row.doseKey,
  administeredOn: row.administeredOn,
  administeredAt: row.administeredAt || null,
  administeredBy: row.administeredBy || null,
  facility: row.facility || null,
  historical: Boolean(row.historical),
  historicalProof: row.historicalProof || null,
  lotNumber: row.lotNumber || null,
  route: row.route || null,
  site: row.site || null,
  immediateReaction: row.immediateReaction || null,
  aefi: row.aefi || null,
  remarks: row.remarks || null,
  enteredAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
});

const presentEdit = (entry) => ({
  _id: String(entry._id),
  at: entry.at.toISOString(),
  byName: entry.byName,
  reason: entry.reason,
  note: entry.note || "",
  changes: entry.changes,
});

/** A visit for this baby today that is not finished: the baby is at the center and doses can be recorded. */
const visitToday = async (babyId, today, session) => {
  const visits = await Appointment.find({ immunizationBabyId: babyId, status: { $in: COMPLETABLE_STATUSES } })
    .select("status slotStart").session(session).lean();
  const visit = visits.find((row) => row.slotStart && todayManila(row.slotStart) === today);
  return visit ? { appointmentId: String(visit._id), status: visit.status } : null;
};

const settings = (schedule) => ({
  sites: visitConfig.SITES,
  routeCodes: visitConfig.ROUTE_CODES,
  immunizationDays: getCategory("immunization").serviceWeekdays,
  reasons: editConfig.EDIT_REASONS,
  proofs: editConfig.PROOFS,
  intervalWarningDays: editConfig.INTERVAL_WARNING_DAYS,
  overdueAfterDays: schedule.dueWindowDays,
});

const getRecordView = async (user, body, session = null) => {
  assertMidwife(user);
  const babyId = assertValidObjectId(body.babyId, "baby");
  const baby = await Baby.findById(babyId).session(session).lean();
  if (!baby) throw notFound("This baby record is unavailable. Refresh the list.");
  const checklist = await getChecklist(user, { babyId: String(baby._id), motherMasterResidentId: baby.motherMasterResidentId });
  const today = todayManila();
  const rows = await Dose.find({ babyId: baby._id }).session(session).lean();
  const identity = (await identitiesByIds([baby.motherMasterResidentId])).get(baby.motherMasterResidentId) ?? null;
  const { schedule } = checklist;
  const edits = await RecordEdit.find({ babyId: baby._id }).sort({ at: -1 }).limit(50).session(session).lean();
  return {
    today,
    version: versionOf(baby, rows),
    baby: { _id: String(baby._id), name: baby.name, sex: baby.sex ?? null, dateOfBirth: baby.dateOfBirth },
    mother: {
      masterResidentId: baby.motherMasterResidentId,
      name: identity?.fullName || checklist.mother.name,
      dateOfBirth: identity?.dateOfBirth || null,
      purok: identity?.purok || null,
      accountLinked: checklist.accountLinked,
    },
    schedule: {
      version: schedule.version,
      activationStatus: schedule.activationStatus,
      dueWindowDays: schedule.dueWindowDays,
      slots: schedule.slots.map(({ key, label, days, months }) => ({ key, label, days, months })),
      vaccines: schedule.vaccines.map(({ key, name, shortName, route, minIntervalDays, doses }) => ({
        key, name, shortName, route, minIntervalDays, doses: doses.map(({ key: doseKey, label, slot }) => ({ key: doseKey, label, slot })),
      })),
    },
    doses: rows.filter((row) => row.state === "administered" && row.administeredOn).map(presentDose),
    nextVisit: checklist.nextScheduledDate ? { on: checklist.nextScheduledDate, booked: true } : checklist.nextProposedDate ? { on: checklist.nextProposedDate, booked: false } : null,
    visitToday: await visitToday(baby._id, today, session),
    batches: await loadVaccineBatchNumbers(schedule.vaccines.map((vaccine) => vaccine.key), session),
    edits: edits.map(presentEdit),
    settings: settings(schedule),
  };
};

module.exports = { getRecordView, versionOf };
