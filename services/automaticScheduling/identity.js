'use strict';
const User = require('../../models/User');
const { lockBookingDay } = require('../appointment/dayLock');
const identityFor = async (record, session) => {
  const user = record.resident
    ? await User.findById(record.resident).select('_id masterResidentId dateOfBirth status role').session(session).lean()
    : record.masterResidentId ? await User.findOne({masterResidentId:record.masterResidentId,role:'resident'}).select('_id masterResidentId dateOfBirth status role').session(session).lean() : null;
  const masterResidentId = user?.masterResidentId || record.masterResidentId;
  const subjectKey = masterResidentId ? `master:${masterResidentId}` : user ? `user:${user._id}` : null;
  return {subjectKey,masterResidentId,resident:user?._id ?? null,user};
};
const lockClinicalSubject = async (record, session) => {
  const identity = await identityFor(record,session);
  if (identity.subjectKey) await lockBookingDay(`care:${identity.subjectKey}`,session);
  return identity;
};
module.exports = { identityFor, lockClinicalSubject };
