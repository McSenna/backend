"use strict";

// Writes BpFollowUpState. A patient enters the list once something was booked for them or
// someone needs to look; quieter outcomes (no reading, a normal reading) only update an entry
// that already exists, so the panel lists the people automation touched, not every BP record.
const State = require("../../models/BpFollowUpState");
const { ATTENTION_STATES, HISTORY_LIMIT } = require("../../config/bpFollowUp");

const OPENS_ENTRY = new Set(["scheduled", "covered", ...ATTENTION_STATES]);
const FIELDS = ["state", "result", "bands", "record", "readingOn", "configRevision", "appointment", "followUpOn", "skippedNewer"];

const subjectKeyOf = ({ resident, masterResidentId }) => (resident ? `user:${resident}` : `master:${masterResidentId}`);

const fieldsOf = (result) => ({
  state: result.state,
  result: result.result ?? null,
  bands: result.bands ?? undefined,
  record: result.recordId ?? null,
  readingOn: result.readingOn ?? null,
  configRevision: result.configRevision ?? null,
  appointment: result.appointmentId ?? null,
  followUpOn: result.followUpOn ?? null,
  skippedNewer: result.skippedNewer ?? 0,
});

const comparable = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
const unchanged = (existing, fields) => FIELDS.every((key) => comparable(existing[key]) === comparable(fields[key]));

/**
 * Records the outcome, with a history line when it changed. "off" is never written: turning
 * automation off freezes each entry where it was, and the panel says automation is off.
 */
const saveState = async ({ subject, result, now, session }) => {
  if (result.state === "off") return;
  const subjectKey = subjectKeyOf(subject);
  const existing = await State.findOne({ subjectKey }).session(session).lean();
  if (!existing && !OPENS_ENTRY.has(result.state)) return;
  const fields = fieldsOf(result);
  if (existing && unchanged(existing, fields)) return;
  await State.updateOne(
    { subjectKey },
    {
      $set: { ...fields, resident: subject.resident ?? null, masterResidentId: subject.masterResidentId ?? null, changedAt: now },
      $push: { history: { $each: [{ at: now, ...fields }], $slice: -HISTORY_LIMIT } },
    },
    { upsert: true, session }
  );
};

/** A run that rolled back: the entry says it failed, so the panel shows it until a later run works. */
const saveFailure = async ({ subject, now }) => {
  const subjectKey = subjectKeyOf(subject);
  await State.updateOne(
    { subjectKey },
    {
      $set: { state: "failed", resident: subject.resident ?? null, masterResidentId: subject.masterResidentId ?? null, changedAt: now },
      $push: { history: { $each: [{ at: now, state: "failed" }], $slice: -HISTORY_LIMIT } },
    },
    { upsert: true }
  );
};

const removeState = (subjectKey, session) => State.deleteOne({ subjectKey }).session(session);

module.exports = { saveState, saveFailure, removeState, subjectKeyOf };
