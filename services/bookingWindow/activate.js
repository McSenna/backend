"use strict";

const BookingPeriod = require("../../models/BookingPeriod");
const Notification = require("../../models/Notification");
const User = require("../../models/User");
const { OPENING_DAY } = require("../../config/bookingWindow");
const { createSystemLog } = require("../systemLogService");
const { bookingWindowOf, clock } = require("./window");

const DUPLICATE_KEY = 11000;

const opensOnFor = (monthKey) => {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 2, OPENING_DAY)).toISOString().slice(0, 10);
};

const monthName = (monthKey) =>
  new Date(`${monthKey}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

const recordPeriod = async (monthKey, now) => {
  const silent = !(await BookingPeriod.exists({}));
  try {
    const { upsertedCount } = await BookingPeriod.updateOne(
      { monthKey },
      { $setOnInsert: { opensOn: opensOnFor(monthKey), openedAt: now, silent } },
      { upsert: true }
    );
    return upsertedCount === 1;
  } catch (error) {
    if (error?.code !== DUPLICATE_KEY) throw error;
    return false;
  }
};

/** Writes each approved resident's notice. The dedupe key makes a repeat a no-op. */
const announce = async (monthKey) => {
  const residents = await User.find({ role: "resident", status: { $in: ["approved", "active"] } }).select("_id").lean();
  if (!residents.length) return 0;
  const operations = residents.map(({ _id }) => ({
    updateOne: {
      filter: { dedupeKey: `booking-open:${monthKey}:${_id}` },
      update: {
        $setOnInsert: {
          recipient: _id,
          type: "booking_window_open",
          title: "Next month is open",
          body: `${monthName(monthKey)} visits are now open.`,
          tone: "info",
        },
      },
      upsert: true,
    },
  }));
  try {
    return (await Notification.bulkWrite(operations, { ordered: false })).upsertedCount;
  } catch (error) {
    // Another worker wrote some of them first; theirs count for it, not for this run.
    if (error?.writeErrors?.some((entry) => entry.code !== DUPLICATE_KEY) || !error?.writeErrors) throw error;
    return error.result?.upsertedCount ?? 0;
  }
};

/**
 * Records the month the window reaches and tells residents, once. Safe to call on
 * every worker pass, and after downtime: whatever is open now is what gets recorded.
 */
const activateBookingPeriod = async ({ now = clock.now() } = {}) => {
  const { monthKey } = bookingWindowOf(now);
  const created = await recordPeriod(monthKey, now);
  const period = await BookingPeriod.findOne({ monthKey }).lean();
  if (period.silent || period.notifiedAt) return { monthKey, created, notified: 0 };

  const notified = await announce(monthKey);
  const closed = await BookingPeriod.findOneAndUpdate({ monthKey, notifiedAt: null }, { $set: { notifiedAt: now } });
  if (closed) {
    await createSystemLog({
      role: "system",
      user: { _id: null, role: "system" },
      action: "BOOKING_MONTH_OPENED",
      description: `Booking opened for ${monthKey}`,
      resource: "BookingPeriod",
      resourceId: monthKey,
      metadata: { monthKey, opensOn: period.opensOn },
    });
  }
  return { monthKey, created, notified };
};

module.exports = { activateBookingPeriod };
