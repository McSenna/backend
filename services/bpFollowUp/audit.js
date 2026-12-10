"use strict";

// System Logs entries for BP follow-up automation. They name the appointment, the account and
// the settings revision only. The reading and its classification stay in BpFollowUpState, which
// only the designated administrator reads (CLAUDE.md section 9: no conditions in logs).
const { createRequiredSystemLog, createSystemLog } = require("../systemLogService");

const SYSTEM = { role: "system", user: { _id: null, role: "system" } };

const followUpMetadata = (appointment, configRevision) => ({
  accountId: String(appointment.resident),
  configRevision,
  period: appointment.bpFollowUp?.period ?? null,
  medicalRecordId: appointment.bpFollowUp?.record ? String(appointment.bpFollowUp.record) : null,
});

const logFollowUpBooked = ({ appointment, configRevision, session }) =>
  createRequiredSystemLog({
    ...SYSTEM,
    session,
    action: "BP_FOLLOW_UP_BOOKED",
    description: "Automated weekly follow-up booked",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: { ...followUpMetadata(appointment, configRevision), slotStart: new Date(appointment.slotStart).toISOString() },
  });

const logFollowUpCancelled = ({ appointment, configRevision, session }) =>
  createRequiredSystemLog({
    ...SYSTEM,
    session,
    action: "BP_FOLLOW_UP_CANCELLED",
    description: "Automated follow-up cancelled after a newer reading in the normal range",
    resource: "Appointment",
    resourceId: String(appointment._id),
    metadata: followUpMetadata(appointment, configRevision),
  });

/** After a rollback, outside any transaction; never throws. */
const logFollowUpFailed = ({ subjectKey, error }) =>
  createSystemLog({
    ...SYSTEM,
    action: "BP_FOLLOW_UP_FAILED",
    success: false,
    description: "Automated follow-up check failed and will be tried again",
    resource: "BpFollowUpState",
    resourceId: subjectKey,
    metadata: { errorName: error?.name ?? null, errorCode: error?.code ?? null },
  });

const logSettingsChanged = ({ req, before, after, session }) =>
  createRequiredSystemLog({
    req,
    session,
    action: "BP_FOLLOW_UP_SETTINGS_CHANGED",
    description: `Designated administrator saved BP follow-up settings (automation ${after.enabled ? "on" : "off"})`,
    resource: "BpFollowUpSettings",
    resourceId: "bp_follow_up",
    metadata: { revision: after.revision, previous: before, next: { enabled: after.enabled, lookbackDays: after.lookbackDays, thresholds: after.thresholds } },
  });

const logAccessDenied = ({ req, reason }) =>
  createSystemLog({
    req,
    action: "BP_FOLLOW_UP_ACCESS_DENIED",
    success: false,
    description: "Refused appointment automation access to an account without the permission",
    resource: "BpFollowUpSettings",
    metadata: { reason, method: req.method },
  });

module.exports = { logFollowUpBooked, logFollowUpCancelled, logFollowUpFailed, logSettingsChanged, logAccessDenied };
