"use strict";

const User = require("../../models/User");
const { normalizeRole } = require("./requestContext");
const { MODULE_RULES } = require("./logClassification");
const { escapeRegex } = require("../../utils/escapeRegex");

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SEVERITIES = ["info", "success", "warning", "error"];
const DEVICE_PLATFORMS = ["android", "ios", "web", "unknown"];
const DEVICE_TYPES = ["phone", "tablet", "desktop", "tv", "unknown"];
const BRAND_KEY = /^[a-z0-9-]{1,40}$/;

const pickFrom = (value, allowed) => {
  const normalized = String(value ?? "").trim().toLowerCase();
  return allowed.includes(normalized) ? normalized : null;
};

const buildDeviceFilter = ({ devicePlatform, deviceType, brand }) => {
  const filter = {};
  const platform = pickFrom(devicePlatform, DEVICE_PLATFORMS);
  const type = pickFrom(deviceType, DEVICE_TYPES);
  const brandKey = String(brand ?? "").trim().toLowerCase();
  if (platform) filter["device.platform"] = platform;
  if (type) filter["device.deviceType"] = type;
  if (BRAND_KEY.test(brandKey)) filter["device.brandKey"] = brandKey;
  return filter;
};

const parseRangeEnd = (value, edge) => {
  const raw = String(value).trim();

  if (DATE_ONLY.test(raw)) {
    const suffix = edge === "start" ? "T00:00:00.000Z" : "T23:59:59.999Z";
    const parsed = new Date(`${raw}${suffix}`);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const buildDateRange = (fromDate, toDate) => {
  const range = {};

  if (fromDate) {
    const from = parseRangeEnd(fromDate, "start");
    if (from) range.$gte = from;
  }
  if (toDate) {
    const to = parseRangeEnd(toDate, "end");
    if (to) range.$lte = to;
  }

  return Object.keys(range).length > 0 ? { createdAt: range } : {};
};


const findMatchingUserIds = async (regex) => {
  const users = await User.find({ $or: [{ fullname: regex }, { email: regex }] })
    .select("_id")
    .lean();
  return users.map((user) => user._id);
};

const buildLogTypeFilter = (logType) => {
  const rule = MODULE_RULES.find((candidate) => candidate.logType === logType);
  if (rule) return { action: rule.test };

  if (logType === "System Event") {
    return { $nor: MODULE_RULES.map((candidate) => ({ action: candidate.test })) };
  }

  return {};
};

const buildSearchFilter = async (search) => {
  const queryString = String(search || "").trim();
  if (!queryString) return null;

  const regex = new RegExp(escapeRegex(queryString), "i");
  const matchingUserIds = await findMatchingUserIds(regex);

  return [
    { action: regex },
    { role: regex },
    { ipAddress: regex },
    { description: regex },
    { resource: regex },
    ...(matchingUserIds.length ? [{ userId: { $in: matchingUserIds } }] : []),
    // A text's entry names its recipient by account id only, so a name search finds it here.
    ...(matchingUserIds.length ? [{ "metadata.sms.recipientId": { $in: matchingUserIds.map(String) } }] : []),
  ];
};

const buildFilters = async ({
  search,
  role,
  action,
  platform,
  severity,
  logType,
  outcome,
  fromDate,
  toDate,
  devicePlatform,
  deviceType,
  brand,
}) => {
  const filters = buildDeviceFilter({ devicePlatform, deviceType, brand });

  // "success" or "failed": the stored success flag, as the summary cards count it.
  if (outcome === "success") filters.success = true;
  if (outcome === "failed") filters.success = false;

  if (role && role !== "all") filters.role = normalizeRole(String(role).trim());
  if (action && action !== "all") filters.action = String(action).trim().toUpperCase();
  if (platform && platform !== "all") filters.platform = String(platform).trim();

  if (severity && severity !== "all" && VALID_SEVERITIES.includes(String(severity).toLowerCase())) {
    filters.severity = String(severity).toLowerCase();
  }

  if (logType && logType !== "all") {
    Object.assign(filters, buildLogTypeFilter(String(logType)));
  }

  const dateRange = buildDateRange(fromDate, toDate);
  if (Object.keys(dateRange).length > 0) Object.assign(filters, dateRange);

  const searchFilter = await buildSearchFilter(search);
  if (searchFilter) filters.$or = searchFilter;

  return filters;
};

const readLogQuery = (query) => ({
  search: query.search ?? "",
  role: query.role ?? "all",
  action: query.action ?? "all",
  platform: query.platform ?? "all",
  severity: query.severity ?? "all",
  logType: query.logType ?? "all",
  outcome: query.outcome === "success" || query.outcome === "failed" ? query.outcome : "all",
  fromDate: query.fromDate,
  toDate: query.toDate,
  devicePlatform: query.devicePlatform,
  deviceType: query.deviceType,
  brand: query.brand,
});

const sortOrderOf = (sort = "desc") => (String(sort).toLowerCase() === "asc" ? 1 : -1);

module.exports = { buildFilters, readLogQuery, sortOrderOf };
