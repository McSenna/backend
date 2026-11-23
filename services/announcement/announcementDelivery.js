"use strict";

const Notification = require("../../models/Notification");
const User = require("../../models/User");
const { SIGN_IN_READY_STATUSES } = require("../../models/user/userStatus");
const logger = require("../../utils/logger");
const { AUDIENCE_ROLES } = require("../../config/announcements");
const { truncateNotificationBody } = require("../appointment/notifications");

const LOCALE = "en-PH";

const formatEventAt = (eventAt) =>
  eventAt.toLocaleString(LOCALE, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

const alertBody = ({ eventAt, location, message }) =>
  truncateNotificationBody(`${formatEventAt(new Date(eventAt))} · ${location}. ${message}`);

// Every account in the audience that can currently sign in, apart from the author.
const recipientFilter = (audience, excludeUserId) => ({
  _id: { $ne: excludeUserId },
  role: { $in: AUDIENCE_ROLES[audience] ?? AUDIENCE_ROLES.Everyone },
  $or: [
    { status: { $in: SIGN_IN_READY_STATUSES } },
    { status: { $in: [null, ""] }, verified: true },
  ],
});

/** How many accounts each audience would notify if this admin posted now. */
const countAudiences = async (authorId) => {
  const [patients, staff, everyone] = await Promise.all(
    ["Patients", "Staff", "Everyone"].map((audience) =>
      User.countDocuments(recipientFilter(audience, authorId))
    )
  );
  return { patients, staff, everyone };
};

// One alert per announcement and account, so no retry or repeated publish can send it twice.
const alertKey = (announcementId, recipientId) => `announcement:${announcementId}:${recipientId}`;

/**
 * Writes one inbox alert per recipient inside the publishing transaction and
 * returns how many were written. Each row is also the push outbox entry, so
 * the push worker picks it up within seconds of the commit, and a rolled-back
 * publish leaves nothing for it to send.
 */
const deliverAnnouncement = async (announcement, authorId, session) => {
  const recipients = await User.find(recipientFilter(announcement.audience, authorId))
    .select("_id")
    .session(session)
    .lean();
  const body = alertBody(announcement);

  if (recipients.length > 0) {
    await Notification.insertMany(
      recipients.map((user) => ({
        recipient: user._id,
        announcement: announcement._id,
        dedupeKey: alertKey(announcement._id, user._id),
        type: "announcement",
        title: announcement.title,
        body,
        tone: "info",
      })),
      { session }
    );
  }

  return recipients.length;
};

/** Keeps alerts already in inboxes in step with an edited announcement. */
const refreshDeliveredAlerts = async (announcement) => {
  try {
    await Notification.updateMany(
      { announcement: announcement._id },
      { $set: { title: announcement.title, body: alertBody(announcement) } }
    );
  } catch (error) {
    logger.error("Failed to refresh announcement alerts", { errorName: error?.name });
  }
};

const removeAlerts = async (announcementId) => {
  try {
    await Notification.deleteMany({ announcement: announcementId });
  } catch (error) {
    // The announcement itself is gone, and an orphaned alert opens as "no longer available".
    logger.error("Failed to remove announcement alerts", {
      announcementId: String(announcementId),
      errorName: error?.name,
    });
  }
};

module.exports = { alertKey, countAudiences, deliverAnnouncement, refreshDeliveredAlerts, removeAlerts };
