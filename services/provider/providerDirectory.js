"use strict";

const User = require("../../models/User");
const ProviderProfile = require("../../models/ProviderProfile");
const { resolveUserStatus } = require("../../models/user/userStatus");
const { PROVIDER_ROLES, isProviderRole } = require("../../config/providerProfile");
const { createSystemLog } = require("../systemLogService");
const { effectiveProfile, readProfileInput } = require("./profileRules");
const { escapeRegex } = require("../../utils/escapeRegex");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { isValidObjectId } = require("../../utils/objectId");

const PAGE_SIZE = 20;
const ACCOUNT_SELECT = "fullname email role status verified profilePhoto";
const ROLE_FILTERS = ["all", ...PROVIDER_ROLES];
const PROFILE_FILTERS = ["all", "active", "inactive"];

const serializeProvider = (user, stored) => ({
  id: String(user._id),
  fullname: user.fullname,
  email: user.email,
  role: user.role,
  status: resolveUserStatus(user),
  profile: effectiveProfile(user.role, stored),
});

const readListQuery = (query = {}) => {
  const role = ROLE_FILTERS.includes(query.role) ? query.role : "all";
  const profile = PROFILE_FILTERS.includes(query.profile) ? query.profile : "all";
  const page = Math.max(1, Number.parseInt(query.page, 10) || 1);
  const search = String(query.search ?? "").trim().slice(0, 100);
  return { role, profile, page, search };
};

// A profile that was never saved counts as active, so "inactive" is the short list to look up.
const inactiveIds = async () => (await ProviderProfile.find({ active: false }).select("user").lean()).map((row) => row.user);

const buildFilter = async ({ role, profile, search }) => {
  const filter = { role: role === "all" ? { $in: PROVIDER_ROLES } : role };
  if (search) {
    const pattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ fullname: pattern }, { email: pattern }];
  }
  if (profile !== "all") filter._id = { [profile === "inactive" ? "$in" : "$nin"]: await inactiveIds() };
  return filter;
};

const countSummary = async () => {
  const [byRole, inactive] = await Promise.all([
    User.aggregate([{ $match: { role: { $in: PROVIDER_ROLES } } }, { $group: { _id: "$role", count: { $sum: 1 } } }]),
    ProviderProfile.countDocuments({ active: false }),
  ]);
  const counts = Object.fromEntries(PROVIDER_ROLES.map((role) => [role, byRole.find((row) => row._id === role)?.count ?? 0]));
  return { total: PROVIDER_ROLES.reduce((sum, role) => sum + counts[role], 0), ...counts, inactive };
};

const profilesByUser = async (users) => {
  const stored = await ProviderProfile.find({ user: { $in: users.map((user) => user._id) } }).lean();
  return new Map(stored.map((row) => [String(row.user), row]));
};

/** Staff who see patients (doctors, midwives, BHWs) with their profiles, a page at a time. */
const listProviders = async (query) => {
  const parsed = readListQuery(query);
  const filter = await buildFilter(parsed);
  const [users, total, summary] = await Promise.all([
    User.find(filter).select(ACCOUNT_SELECT).sort({ fullname: 1, _id: 1 }).skip((parsed.page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
    User.countDocuments(filter),
    countSummary(),
  ]);
  const profiles = await profilesByUser(users);
  return { providers: users.map((user) => serializeProvider(user, profiles.get(String(user._id)))), total, page: parsed.page, pageSize: PAGE_SIZE, summary };
};

const loadProvider = async (userId) => {
  if (!isValidObjectId(userId)) throw badRequest("A valid user id is required.", ERROR_CODES.VALIDATION_ERROR);
  const user = await User.findById(userId).select(ACCOUNT_SELECT).lean();
  if (!user) throw notFound("User not found.", ERROR_CODES.USER_NOT_FOUND);
  if (!isProviderRole(user.role)) throw conflict("Only doctors, midwives and BHWs have a provider profile.", ERROR_CODES.CONFLICT);
  return user;
};

const readVersion = (value) => {
  if (value === null) return null;
  const version = typeof value === "string" ? new Date(value) : null;
  if (!version || Number.isNaN(version.getTime())) throw badRequest("Send the updatedAt value this form was opened with.", ERROR_CODES.VALIDATION_ERROR);
  return version;
};

const staleSave = () => conflict("This provider profile changed in another session. Reload it and try again.", ERROR_CODES.CONFLICT);

// A profile is saved for the first time when the form was opened with none (version null).
const saveProfile = async ({ user, version, input, actorId }) => {
  if (version === null) {
    const defaults = effectiveProfile(user.role, null);
    try {
      return (await ProviderProfile.create({ displayTitle: defaults.displayTitle, specialty: defaults.specialty, services: defaults.services, active: defaults.active, ...input, user: user._id, createdBy: actorId, updatedBy: actorId })).toObject();
    } catch (error) {
      if (error?.code === 11000) throw staleSave();
      throw error;
    }
  }
  const saved = await ProviderProfile.findOneAndUpdate({ user: user._id, updatedAt: version }, { $set: { ...input, updatedBy: actorId } }, { returnDocument: "after", runValidators: true }).lean();
  if (!saved) throw staleSave();
  return saved;
};

/** Saves title, specialty, services or active on one provider's profile, refusing a stale form. */
const updateProviderProfile = async ({ userId, body = {}, req }) => {
  if (!("updatedAt" in body)) throw badRequest("Send the updatedAt value this form was opened with.", ERROR_CODES.VALIDATION_ERROR);
  const { updatedAt, ...fields } = body;
  const version = readVersion(updatedAt);
  const user = await loadProvider(userId);
  const input = readProfileInput(fields, user.role, { partial: true });
  if (Object.keys(input).length === 0) throw badRequest("Change at least one profile field.", ERROR_CODES.VALIDATION_ERROR);

  const saved = await saveProfile({ user, version, input, actorId: req.user.userId });
  await createSystemLog({
    req,
    action: "PROVIDER_PROFILE_UPDATED",
    role: req.user.role,
    description: `Admin updated the provider profile of ${user.fullname}`,
    resource: "ProviderProfile",
    resourceId: String(saved._id),
    metadata: { targetUserId: String(user._id), fields: Object.keys(input) },
  });
  return serializeProvider(user, saved);
};

module.exports = { listProviders, updateProviderProfile, serializeProvider, loadProvider, PAGE_SIZE };
