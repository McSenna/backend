'use strict';
const User = require('../../models/User');
const Profile = require('../../models/ProviderProfile');
const Absence = require('../../models/ProviderAbsence');
const Appointment = require('../../models/Appointment');
const { getQueueRole } = require('../../config/consultationCategories');
const { effectiveProfile } = require('../provider/profileRules');
const { hasConflict } = require('../../utils/slotAvailability');
const { SLOT_OCCUPYING_STATUSES } = require('../queueScope');

const availableProviders = async (categoryKey, day, session, ids = null) => {
  const users = await User.find({role:getQueueRole(categoryKey), status:{$in:['active','approved']}, ...(ids ? {_id:{$in:ids}} : {})}).select('_id role').session(session).lean();
  const profiles = await Profile.find({user:{$in:users.map((user)=>user._id)}}).session(session).lean();
  const away = await Absence.find({provider:{$in:users.map((user)=>user._id)}, startDate:{$lte:day},endDate:{$gte:day}}).session(session).lean();
  return users.filter((user) => {
    const profile = effectiveProfile(user.role,profiles.find((row)=>String(row.user)===String(user._id)));
    return profile.active && profile.services.includes(categoryKey) && !away.some((row)=>String(row.provider)===String(user._id));
  });
};
const providerAt = async (providers, start, end, session, excludeId) => {
  for (const provider of providers) {
    const booked = await Appointment.find({scheduledProvider:provider._id,status:{$in:SLOT_OCCUPYING_STATUSES},slotStart:{$lt:end},slotEnd:{$gt:start}}).select('_id slotStart slotEnd').session(session).lean();
    if (!hasConflict(booked,start,end,excludeId ? String(excludeId) : null)) return provider._id;
  }
  return null;
};
module.exports = { availableProviders, providerAt };
