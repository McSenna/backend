"use strict";

// Counts people, not records. A record belongs to a person the way the resident's own record
// list decides it (medicalRecord/residentRecordQuery.js): appointment records by account,
// encoded records by the master list identity, which counts as the account that holds it.
const User = require("../../../models/User");
const { ENCODABLE_SOURCES } = require("../../../config/medicalRecordSources");

const ENCODABLE = new Set(ENCODABLE_SOURCES);

const masterIdOf = (record) =>
  !record.resident && ENCODABLE.has(record.source) && typeof record.masterResidentId === "string" && record.masterResidentId
    ? record.masterResidentId
    : null;

/** Returns a function giving each record its person key, or null when it names nobody. */
const personKeyer = async (records) => {
  const masterIds = [...new Set(records.map(masterIdOf).filter(Boolean))];
  const holders = masterIds.length
    ? await User.find({ role: "resident", masterResidentId: { $in: masterIds } }).select("_id masterResidentId").lean()
    : [];
  const accountOf = new Map(holders.map((user) => [user.masterResidentId, String(user._id)]));

  return (record) => {
    if (record.resident) return `user:${record.resident}`;
    const masterId = masterIdOf(record);
    if (!masterId) return null;
    return accountOf.has(masterId) ? `user:${accountOf.get(masterId)}` : `master:${masterId}`;
  };
};

/** How many different people the records belong to. */
const countPeople = async (records) => {
  const keyOf = await personKeyer(records);
  return new Set(records.map(keyOf).filter(Boolean)).size;
};

module.exports = { personKeyer, countPeople };
