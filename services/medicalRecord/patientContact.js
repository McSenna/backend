"use strict";

// The patient's address and master list ID for one opened record, which printed
// prescriptions and lab requests carry (kape, 2026-12-13). Sent with the record
// detail only, never with list rows. The master list's address is the official
// one; the account's stands in when the patient is not on the list.

const MasterResident = require("../../models/MasterResident");
const User = require("../../models/User");
const { isAppointmentSource } = require("../../config/medicalRecordSources");

const patientContactOf = async (record) => {
  const accountId = isAppointmentSource(record.source) ? record.resident?._id ?? record.resident : null;
  const account = accountId ? await User.findById(accountId).select("address masterResidentId").lean() : null;
  const masterResidentId = record.masterResidentId ?? account?.masterResidentId ?? null;
  const master = masterResidentId ? await MasterResident.findOne({ masterResidentId }).select("address").lean() : null;
  return { address: master?.address || account?.address || "", masterResidentId };
};

module.exports = { patientContactOf };
