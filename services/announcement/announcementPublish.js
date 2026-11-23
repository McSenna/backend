"use strict";

const mongoose = require("mongoose");
const Announcement = require("../../models/Announcement");
const logger = require("../../utils/logger");
const { badRequest, serviceUnavailable } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { deliverAnnouncement } = require("./announcementDelivery");

const DUPLICATE_KEY = 11000;
const REQUEST_KEY_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

// Optional, so an older admin build can still post; without it a retried
// request after a lost response posts again.
const parseAnnouncementRequestKey = (raw) => {
  if (raw == null || raw === "") return null;
  if (typeof raw !== "string" || !REQUEST_KEY_PATTERN.test(raw)) {
    throw badRequest("The announcement request could not be read. Please try again.", ERROR_CODES.VALIDATION_ERROR);
  }
  return raw;
};

const inTransaction = async (work) => {
  const session = await mongoose.startSession();
  let result;
  try {
    // withTransaction may run `work` again after a transient error, so `work` starts from scratch each time.
    await session.withTransaction(async () => {
      result = await work(session);
    });
  } finally {
    await session.endSession();
  }
  return result;
};

const findReplay = (adminId, requestKey) =>
  requestKey ? Announcement.findOne({ createdBy: adminId, requestKey }) : null;

/**
 * Saves a new announcement. A posted one is published at once, whatever its
 * event date: the row and every inbox alert commit together or not at all.
 * A repeated request key returns the first announcement and sends nothing.
 */
const insertAnnouncement = async ({ values, adminId, requestKey, now = new Date() }) => {
  const earlier = await findReplay(adminId, requestKey);
  if (earlier) return earlier;

  const row = new Announcement({
    ...values,
    createdBy: adminId,
    ...(requestKey ? { requestKey } : {}),
    publishedAt: values.isDraft ? null : now,
  });
  await row.validate();

  try {
    return await inTransaction(async (session) => {
      const [announcement] = await Announcement.create([row.toObject()], { session });
      if (!values.isDraft) {
        announcement.recipientCount = await deliverAnnouncement(announcement, adminId, session);
        await announcement.save({ session });
      }
      return announcement;
    });
  } catch (error) {
    if (error?.code === DUPLICATE_KEY && requestKey) {
      const replay = await findReplay(adminId, requestKey);
      if (replay) return replay;
    }
    if (values.isDraft) throw error;
    logger.error("Failed to deliver announcement notifications", { errorName: error?.name });
    throw serviceUnavailable("The announcement could not be sent right now. Nothing was posted; please try again.");
  }
};

/**
 * Posts a draft with the admin's latest edits. Only the request that flips
 * `isDraft` sends alerts, so a double press or a retry cannot notify twice.
 * Returns null when another request had already posted it.
 */
const publishDraft = async ({ id, values, adminId, now = new Date() }) => {
  try {
    return await inTransaction(async (session) => {
      const claimed = await Announcement.findOneAndUpdate(
        { _id: id, isDraft: true },
        { $set: { ...values, isDraft: false, publishedAt: now } },
        { session, returnDocument: "after", runValidators: true }
      );
      if (!claimed) return null;
      claimed.recipientCount = await deliverAnnouncement(claimed, adminId, session);
      await claimed.save({ session });
      return claimed;
    });
  } catch (error) {
    logger.error("Failed to deliver announcement notifications", { errorName: error?.name });
    // Keep what was typed. The condition never turns a posted announcement back into a draft.
    await Announcement.updateOne({ _id: id, isDraft: true }, { $set: { ...values, isDraft: true } }).catch(
      (saveError) => logger.error("Failed to keep the edits of an unsent draft", { errorName: saveError?.name })
    );
    throw serviceUnavailable("The announcement could not be sent right now. It is still saved as a draft; please try again.");
  }
};

module.exports = { insertAnnouncement, parseAnnouncementRequestKey, publishDraft };
