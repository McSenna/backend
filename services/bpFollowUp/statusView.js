"use strict";

// The designated administrator's list of patients BP follow-up automation touched: the reading
// behind each decision, its classification, the follow-up and why automation stopped or could
// not go on. Read only; it never writes, so opening the panel cannot start a sync.
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const State = require("../../models/BpFollowUpState");
const User = require("../../models/User");
const { STATES } = require("../../config/bpFollowUp");
const { badRequest } = require("../../utils/AppError");
const { identitiesByIds } = require("../masterList/medicalIdentityLookup");

const PAGE_SIZE = 20;
const MAX_PAGE = 10000;
const FILTERS = Object.freeze({
  all: null,
  active: ["scheduled", "covered"],
  attention: ["has_open_appointment", "no_open_slot", "no_account", "unclassifiable", "failed", "resident_cancelled"],
  stopped: ["normal", "reading_too_old", "no_reading"],
});

const readQuery = (query) => {
  const filter = String(query?.filter ?? "all");
  if (!Object.hasOwn(FILTERS, filter)) throw badRequest("Choose a filter: all, active, attention or stopped.");
  const page = Number(query?.page ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > MAX_PAGE) throw badRequest("The page must be a whole number from 1.");
  return { filter, page };
};

const byId = (rows) => new Map(rows.map((row) => [String(row._id), row]));

const loadJoins = async (rows) => {
  const ids = (key) => rows.map((row) => row[key]).filter(Boolean);
  const [users, records, appointments, masters] = await Promise.all([
    User.find({ _id: { $in: ids("resident") } }).select("fullname").lean(),
    MedicalRecord.find({ _id: { $in: ids("record") } }).withDeleted().select("completedAt serviceDetails.systolic serviceDetails.diastolic deletedAt").lean(),
    Appointment.find({ _id: { $in: ids("appointment") } }).select("status slotStart source statusHistory").lean(),
    identitiesByIds(rows.filter((row) => !row.resident).map((row) => row.masterResidentId)),
  ]);
  return { users: byId(users), records: byId(records), appointments: byId(appointments), masters };
};

const present = (row, joins) => {
  const record = row.record ? joins.records.get(String(row.record)) : null;
  const appointment = row.appointment ? joins.appointments.get(String(row.appointment)) : null;
  const master = row.resident ? null : joins.masters.get(row.masterResidentId);
  return {
    id: row.subjectKey,
    patientName: (row.resident ? joins.users.get(String(row.resident))?.fullname : master?.fullName) || null,
    hasAccount: Boolean(row.resident),
    state: row.state,
    result: row.result,
    bands: row.bands ?? null,
    reading: record && !record.deletedAt
      ? { recordId: String(record._id), takenOn: row.readingOn, systolic: record.serviceDetails?.systolic ?? null, diastolic: record.serviceDetails?.diastolic ?? null, unit: "mmHg" }
      : null,
    configRevision: row.configRevision,
    skippedNewer: row.skippedNewer ?? 0,
    followUp: appointment
      ? { appointmentId: String(appointment._id), status: appointment.status, slotStart: appointment.slotStart, automated: appointment.source === "auto_bp_follow_up", cancelNote: appointment.status === "cancelled" ? appointment.statusHistory?.at(-1)?.note ?? null : null }
      : null,
    followUpOn: row.followUpOn,
    changedAt: row.changedAt,
  };
};

const countsByState = async () => {
  const rows = await State.aggregate([{ $group: { _id: "$state", count: { $sum: 1 } } }]);
  return Object.fromEntries(STATES.map((state) => [state, rows.find((row) => row._id === state)?.count ?? 0]));
};

const listPatients = async (query) => {
  const { filter, page } = readQuery(query);
  const where = FILTERS[filter] ? { state: { $in: FILTERS[filter] } } : {};
  const [rows, total, counts] = await Promise.all([
    State.find(where).sort({ changedAt: -1, _id: -1 }).skip((page - 1) * PAGE_SIZE).limit(PAGE_SIZE).select("-history").lean(),
    State.countDocuments(where),
    countsByState(),
  ]);
  const joins = await loadJoins(rows);
  return { patients: rows.map((row) => present(row, joins)), page, pageSize: PAGE_SIZE, total, counts };
};

module.exports = { listPatients, FILTERS };
