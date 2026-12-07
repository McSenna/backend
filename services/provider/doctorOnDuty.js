"use strict";

const User = require("../../models/User");
const ProviderProfile = require("../../models/ProviderProfile");
const { BLOCKED_STATUSES, resolveUserStatus } = require("../../models/user/userStatus");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { isValidObjectId } = require("../../utils/objectId");
const { titledName } = require("./profileRules");

// One mission day is run by a small team; the form offers one, the API allows a few.
const MAX_DOCTORS_ON_DUTY = 3;

const profileMap = async (userIds) => {
  const rows = await ProviderProfile.find({ user: { $in: userIds } }).select("user displayTitle specialty active").lean();
  return new Map(rows.map((row) => [String(row.user), row]));
};

const isAvailable = (user, profile) =>
  user.role === "doctor" && user.verified !== false && !BLOCKED_STATUSES.includes(resolveUserStatus(user)) && profile?.active !== false;

const loadDoctors = async (filter) => {
  const users = await User.find({ role: "doctor", ...filter }).select("fullname role status verified").sort({ fullname: 1 }).lean();
  const profiles = await profileMap(users.map((user) => user._id));
  return users.map((user) => ({ user, profile: profiles.get(String(user._id)) ?? null }));
};

/** Doctors a mission can name as on duty: signed-in-ready accounts whose profile is active. */
const readDoctorsOnDutyOptions = async () =>
  (await loadDoctors({}))
    .filter(({ user, profile }) => isAvailable(user, profile))
    .map(({ user, profile }) => ({ _id: String(user._id), fullname: user.fullname, displayTitle: profile?.displayTitle ?? "", specialty: profile?.specialty ?? null }));

const notADoctor = () => badRequest("Choose the doctor on duty from the list of active doctors.", ERROR_CODES.VALIDATION_ERROR, { fieldErrors: { providers: "Choose an active doctor." } });

/**
 * The doctors on duty a mission form sent. `undefined` means the form did not
 * send the field: the mission keeps `fallback` (its current list, or on a new
 * mission the doctor creating it).
 */
const readMissionProviders = async (value, fallback) => {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || value.length > MAX_DOCTORS_ON_DUTY) throw notADoctor();
  const ids = [...new Set(value.map(String))];
  if (ids.some((id) => !isValidObjectId(id))) throw notADoctor();
  if (ids.length === 0) return [];
  const found = await loadDoctors({ _id: { $in: ids } });
  if (found.length !== ids.length || !found.every(({ user, profile }) => isAvailable(user, profile))) throw notADoctor();
  return ids;
};

/** A new mission names its creator when the creator is an available doctor; an admin-made one names nobody. */
const defaultMissionProviders = async (creatorId) => {
  const [entry] = await loadDoctors({ _id: creatorId });
  return entry && isAvailable(entry.user, entry.profile) ? [String(creatorId)] : [];
};

/** "Dr. Ana Cruz" (names joined by commas), or null when the mission names nobody. */
const doctorOnDutyLabel = async (mission) => {
  const ids = (mission?.providers ?? []).map((entry) => String(entry?._id ?? entry));
  if (ids.length === 0) return null;
  const doctors = await loadDoctors({ _id: { $in: ids } });
  const names = ids
    .map((id) => doctors.find(({ user }) => String(user._id) === id))
    .filter(Boolean)
    .map(({ user, profile }) => titledName(user.fullname, profile?.displayTitle));
  return names.length > 0 ? names.join(", ") : null;
};

module.exports = { MAX_DOCTORS_ON_DUTY, readDoctorsOnDutyOptions, readMissionProviders, defaultMissionProviders, doctorOnDutyLabel };
