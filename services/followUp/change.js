"use strict";

const Appointment = require("../../models/Appointment");
const { conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { notice } = require("../automaticScheduling/notice");
const { dayKeyOf } = require("../immunization/weeklyCalendar");
const { nextOpenFollowUpDay } = require("./dateRules");
const { findFollowUpSlot } = require("./slot");
const { followUpKey } = require("./book");

const OPEN = ["pending", "confirmed", "rescheduled"];

/** Puts a follow-up on the next day after `after` with room. The caller saves the row. */
const moveFollowUp = async ({ row, after, session, now = new Date() }) => {
  const from = after && after > now ? after : now;
  const search = { categoryKey: row.consultationType, doctorId: row.scheduledProvider, session, excludeId: String(row._id), now };
  const dayKey = await nextOpenFollowUpDay({ ...search, fromDayKey: dayKeyOf(from) });
  const slot = dayKey ? await findFollowUpSlot({ ...search, dayKey }) : null;
  if (!slot) throw conflict("No eligible replacement date is available. Contact the health center.", ERROR_CODES.FOLLOW_UP_DATE_UNAVAILABLE);

  const previousSlotStart = row.slotStart;
  row.set({
    status: "rescheduled",
    clinicalDueOn: dayKey,
    missionSchedule: slot.missionId,
    assignedDurationMinutes: slot.durationMinutes,
    slotStart: slot.start,
    slotEnd: slot.end,
    assignedAt: now,
    schedulingIssue: null,
  });
  await notice(row, "appointment_rescheduled", session, slot.start.toISOString(), { previousSlotStart });
};

/** A record removed from normal views takes its open follow-up with it. */
const cancelFollowUpOf = async (record, { session, now = new Date(), actorId }) => {
  const row = await Appointment.findOne({ automationEventKey: followUpKey(record._id), status: { $in: OPEN } }).session(session);
  if (!row) return;
  const reason = "The visit record it came from was removed";
  row.schedulingHistory.push({ fromStart: row.slotStart, fromEnd: row.slotEnd, reason, actor: actorId, at: now });
  row.status = "cancelled";
  row.cancelReason = reason;
  row.automationActiveKey = undefined;
  row.statusHistory.push({ status: "cancelled", timestamp: now, changedBy: actorId, note: reason });
  await row.save({ session });
  await notice(row, "appointment_cancelled", session, "record-removed", { previousSlotStart: row.slotStart });
};

module.exports = { moveFollowUp, cancelFollowUpOf };
