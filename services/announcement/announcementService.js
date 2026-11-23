"use strict";

const Announcement = require("../../models/Announcement");
const { badRequest, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId, isValidObjectId } = require("../../utils/objectId");
const { ANNOUNCEMENT_AUDIENCES, ANNOUNCEMENT_PAGE, AUDIENCE_ROLES } = require("../../config/announcements");
const { validateAnnouncementInput } = require("./announcementValidation");
const { countAudiences, refreshDeliveredAlerts, removeAlerts } = require("./announcementDelivery");
const { insertAnnouncement, parseAnnouncementRequestKey, publishDraft } = require("./announcementPublish");

const toIso = (value) => (value ? new Date(value).toISOString() : null);

const toAnnouncement = (row, { includeAdminFields = false } = {}) => {
  const item = {
    id: String(row._id),
    title: row.title,
    message: row.message,
    // Null only on a draft saved before its date was chosen.
    eventAt: toIso(row.eventAt),
    location: row.location ?? "",
    audience: row.audience ?? "Everyone",
    expiresAt: toIso(row.expiresAt),
    createdAt: toIso(row.createdAt),
    publishedAt: toIso(row.publishedAt),
  };

  if (!includeAdminFields) return item;

  return {
    ...item,
    isDraft: Boolean(row.isDraft),
    updatedAt: toIso(row.updatedAt),
    recipientCount: row.recipientCount ?? 0,
    postedBy: row.createdBy?.fullname ?? null,
  };
};

const notFoundError = () =>
  notFound("This announcement is no longer available.", ERROR_CODES.ANNOUNCEMENT_NOT_FOUND);

const loadForAdmin = async (id) => {
  const announcementId = assertValidObjectId(id, "announcement");
  const announcement = await Announcement.findById(announcementId);
  if (!announcement) throw notFoundError();
  return announcement;
};

const adminView = async (announcement) => {
  await announcement.populate("createdBy", "fullname");
  return toAnnouncement(announcement.toObject(), { includeAdminFields: true });
};

/** Saves a new announcement; a posted one notifies its audience now, not on its event date. */
const createAnnouncement = async ({ input, adminId }) => {
  const values = validateAnnouncementInput(input);
  const requestKey = parseAnnouncementRequestKey(input?.requestKey);
  return adminView(await insertAnnouncement({ values, adminId, requestKey }));
};

/**
 * Saves an edit. Posting a draft sends its alerts now; editing a posted
 * announcement updates the alerts already delivered instead of sending new ones.
 */
const updateAnnouncement = async ({ id, input, adminId }) => {
  const announcement = await loadForAdmin(id);
  const values = validateAnnouncementInput(input, { current: announcement.toObject() });

  if (announcement.isDraft && !values.isDraft) {
    const published = await publishDraft({ id: announcement._id, values, adminId });
    if (published) return adminView(published);
    // Another request posted it first; apply these edits like any edit of a posted one.
    return updateAnnouncement({ id, input, adminId });
  }

  announcement.set(values);
  await announcement.save();
  if (!values.isDraft) await refreshDeliveredAlerts(announcement);

  return adminView(announcement);
};

/** Removes the announcement and every inbox alert that points at it. */
const deleteAnnouncement = async (id) => {
  const announcement = await loadForAdmin(id);
  await Announcement.deleteOne({ _id: announcement._id });
  await removeAlerts(announcement._id);
  return { id: String(announcement._id), title: announcement.title };
};

const parseLimit = (raw) => {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) return ANNOUNCEMENT_PAGE.defaultLimit;
  return Math.min(parsed, ANNOUNCEMENT_PAGE.maxLimit);
};

const audiencesFor = (role) =>
  ANNOUNCEMENT_AUDIENCES.filter((audience) => AUDIENCE_ROLES[audience].includes(role));

/**
 * What a non-admin reader may see: posted, not ended, and meant for their role.
 * Rows written before audiences existed have no audience or end date, and
 * `$in: [null]` / `null` match a missing field, so they stay visible to everyone.
 */
const feedFilter = (role, now = new Date()) => ({
  isDraft: { $ne: true },
  audience: { $in: [...audiencesFor(role), null] },
  $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
});

/** Newest first. The cursor is the last id served; ObjectIds sort by creation time. */
const listAnnouncements = async ({ query = {}, role = null, includeAdminFields = false } = {}) => {
  const limit = parseLimit(query.limit);
  const cursor = typeof query.cursor === "string" ? query.cursor : "";

  if (cursor && !isValidObjectId(cursor)) {
    throw badRequest("Invalid announcement cursor.", ERROR_CODES.INVALID_ID);
  }

  const clauses = [
    ...(cursor ? [{ _id: { $lt: cursor } }] : []),
    ...(includeAdminFields ? [] : [feedFilter(role)]),
  ];

  let finder = Announcement.find(clauses.length ? { $and: clauses } : {})
    .sort({ _id: -1 })
    .limit(limit + 1);

  if (includeAdminFields) finder = finder.populate("createdBy", "fullname");

  const rows = await finder.lean();
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  return {
    announcements: page.map((row) => toAnnouncement(row, { includeAdminFields })),
    hasMore,
    nextCursor: hasMore ? String(page[page.length - 1]._id) : null,
  };
};

/** One announcement from the shared feed, as a notification opens it. */
const getAnnouncement = async (id, role) => {
  const announcementId = assertValidObjectId(id, "announcement");
  const row = await Announcement.findOne({ $and: [{ _id: announcementId }, feedFilter(role)] }).lean();
  if (!row) throw notFoundError();
  return toAnnouncement(row);
};

module.exports = {
  countAudiences,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  listAnnouncements,
  updateAnnouncement,
  validateAnnouncementInput,
  toAnnouncement,
};
