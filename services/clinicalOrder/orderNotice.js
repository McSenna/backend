"use strict";

// Tells the resident that their record changed, in the app inbox only. The
// notice never names a medicine, a test or a result (CLAUDE.md §9), its type
// is not one the SMS outbox texts, and push sends the generic fallback line.

const Notification = require("../../models/Notification");
const logger = require("../../utils/logger");
const { residentOwnersOf } = require("../medicalRecord/residentRecordQuery");

const NOTICE_TYPE = "health_record_update";

const noticeFor = (recipient, record) => ({
  recipient,
  appointment: record.appointment ?? null,
  type: NOTICE_TYPE,
  title: "Health record update",
  body: "You have a health record update. Open your medical records to see it.",
  tone: "info",
});

/** Best effort: the order is already saved, so a failed notice is logged, never thrown. */
const notifyRecordOwners = async (record) => {
  try {
    const owners = await residentOwnersOf(record);
    if (owners.length === 0) return;
    await Notification.insertMany(owners.map((owner) => noticeFor(owner, record)));
  } catch (error) {
    logger.error("Failed to queue a health record notice", { errorName: error?.name });
  }
};

module.exports = { notifyRecordOwners, NOTICE_TYPE };
