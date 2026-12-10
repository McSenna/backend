"use strict";

// What reconcile.js reads about one patient. Records belong to a person the same way the
// resident's own record list decides it (residentRecordQuery.js): appointment records by
// account, encoded records by the master list identity the account holds.
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const User = require("../../models/User");
const { ENCODABLE_SOURCES } = require("../../config/medicalRecordSources");
const { SERVICE } = require("../../config/bpFollowUp");
const { SIGN_IN_READY_STATUSES, resolveUserStatus } = require("../../models/user/userStatus");
const { todayManila } = require("../immunization/calendar");
const { readingOf } = require("./classify");

// How many of the newest records are looked through for a usable reading.
const SCAN_LIMIT = 25;
const ACTIVE = Object.freeze(["confirmed", "rescheduled", "processing"]);

/** The account a follow-up can be booked for: a resident who can sign in. */
const loadAccount = async (residentId, session) => {
  const account = await User.findById(residentId).select("_id role status verified masterResidentId dateOfBirth").session(session).lean();
  if (!account || account.role !== "resident") return null;
  return { ...account, usable: SIGN_IN_READY_STATUSES.includes(resolveUserStatus(account)) };
};

const recordOwners = ({ residentId, masterResidentId }) => {
  const owners = [];
  if (residentId) owners.push({ resident: residentId });
  if (masterResidentId) owners.push({ masterResidentId, source: { $in: ENCODABLE_SOURCES } });
  return owners;
};

/**
 * The newest usable reading by date of care, never by when it was typed in, so a paper record
 * entered today for last month does not replace this week's reading. Ties go to the record
 * saved later. Deleted records are hidden by the model. Newer records with unusable numbers
 * are skipped and counted, so the panel can say so.
 */
const latestReading = async (identity, session) => {
  const owners = recordOwners(identity);
  if (owners.length === 0) return { latest: null, skippedNewer: 0 };
  const records = await MedicalRecord.find({ serviceType: SERVICE, $or: owners })
    .sort({ completedAt: -1, createdAt: -1, _id: -1 })
    .limit(SCAN_LIMIT)
    .select("_id completedAt serviceDetails")
    .session(session)
    .lean();
  let skippedNewer = 0;
  for (const record of records) {
    const reading = readingOf(record);
    if (!reading.ok) {
      skippedNewer += 1;
      continue;
    }
    return { latest: { recordId: record._id, readingOn: todayManila(record.completedAt), reading }, skippedNewer };
  }
  return { latest: null, skippedNewer };
};

/** This account's BP visits that still hold a time from the start of today, earliest first. */
const upcomingVisits = (residentId, today, session) =>
  Appointment.find({
    resident: residentId,
    consultationType: SERVICE,
    status: { $in: ACTIVE },
    slotStart: { $gte: new Date(`${today}T00:00:00+08:00`) },
  })
    .sort({ slotStart: 1, _id: 1 })
    .select("_id source status slotStart bpFollowUp")
    .session(session)
    .lean();

module.exports = { loadAccount, latestReading, upcomingVisits, recordOwners };
