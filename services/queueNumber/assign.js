"use strict";

const mongoose = require("mongoose");
const QueueCounter = require("../../models/QueueCounter");
const { getQueueRole } = require("../../config/consultationCategories");
const { dayKeyOf, startOfDay } = require("../immunization/weeklyCalendar");

const DUPLICATE_KEY = 11000;
const HOLDS = new Set(["confirmed", "rescheduled", "processing", "completed"]);
const WAITING = ["confirmed", "rescheduled", "processing"];

/**
 * The key's next number. Created and counted by one upsert inside the caller's
 * transaction: a write beside it (a first-time create) would wait for the
 * transaction while the transaction waited for it.
 */
const nextNumber = async (key, session, retried = false) => {
  try {
    const counter = await QueueCounter.findOneAndUpdate({ key }, { $inc: { last: 1 } }, { upsert: true, returnDocument: "after", session });
    return counter.last;
  } catch (error) {
    // Someone else created the day's counter first.
    if (error?.code !== DUPLICATE_KEY || retried) throw error;
    if (!session?.inTransaction()) return nextNumber(key, session, true);
    const retry = new mongoose.mongo.MongoError(`Queue counter ${key} was just created; retrying the transaction`);
    retry.addErrorLabel("TransientTransactionError");
    throw retry;
  }
};

/**
 * Gives the visit the number its status and time call for, or takes it away.
 * The caller saves `doc`. A move to another day or line takes a new number.
 */
const syncQueueNumber = async (doc, session) => {
  const key =
    HOLDS.has(doc.status) && doc.slotStart
      ? `${dayKeyOf(new Date(doc.slotStart))}:${getQueueRole(doc.consultationType)}`
      : null;
  if (!key) {
    if (doc.queueKey || doc.queueNumber) {
      doc.queueKey = undefined;
      doc.queueNumber = undefined;
    }
    return;
  }
  // A retried transaction leaves a rolled-back number on the document in memory.
  const stale = typeof doc.isModified === "function" && doc.isModified("queueKey");
  if (doc.queueKey === key && doc.queueNumber && !stale) return;
  doc.queueNumber = await nextNumber(key, session);
  doc.queueKey = key;
};

/** Numbers booked visits saved before numbering, or by a write that skips the model hooks. */
const fillMissingQueueNumbers = async ({ now = new Date() } = {}) => {
  const Appointment = mongoose.model("Appointment");
  const rows = await Appointment.find({ status: { $in: WAITING }, slotStart: { $gte: startOfDay(now) }, queueNumber: null }).sort({ createdAt: 1, _id: 1 });
  const counts = { filled: 0, failed: 0 };
  for (const row of rows) {
    try {
      await row.save({ validateModifiedOnly: true });
      counts.filled += 1;
    } catch {
      counts.failed += 1;
    }
  }
  return counts;
};

module.exports = { syncQueueNumber, fillMissingQueueNumbers };
