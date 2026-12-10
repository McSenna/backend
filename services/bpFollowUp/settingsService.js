"use strict";

// Reads and saves the BP follow-up settings. A save is checked whole (complete, unambiguous
// thresholds and a lookback window), written against the revision the page loaded, and
// audited in the same transaction. The settings watcher (instantSync.js) then re-checks every
// patient, on every server sharing the database.
const Settings = require("../../models/BpFollowUpSettings");
const { LOOKBACK_LIMITS, MEASURES, SETTINGS_ID, measureLimits } = require("../../config/bpFollowUp");
const { badRequest, conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { runInTransaction } = require("../inventory/transactionRunner");
const { readSettingsInput } = require("./thresholdRules");
const { logSettingsChanged } = require("./audit");

const CONFLICT = "These settings changed in another session. Reload the page to see them, then make your change again.";

const plain = (saved) =>
  saved ? { enabled: saved.enabled, lookbackDays: saved.lookbackDays, thresholds: JSON.parse(JSON.stringify(saved.thresholds)) } : null;

/** What the panel needs: the saved values (or none), the revision and the form's limits and units. */
const settingsView = async () => {
  const saved = await Settings.findById(SETTINGS_ID).lean();
  return {
    configured: Boolean(saved),
    enabled: saved?.enabled ?? false,
    thresholds: saved ? plain(saved).thresholds : null,
    lookbackDays: saved?.lookbackDays ?? null,
    revision: saved?.revision ?? 0,
    updatedAt: saved?.updatedAt ?? null,
    limits: { measures: MEASURES.map((key) => ({ key, ...measureLimits()[key] })), lookbackDays: LOOKBACK_LIMITS },
  };
};

const same = (before, value) => JSON.stringify(before) === JSON.stringify(plain(value));

// The body maps each field to its first problem, the shape the app's error parser reads,
// so the page can mark every input at once.
const validationError = (errors) => {
  const fieldErrors = {};
  for (const { field, message } of errors) fieldErrors[field] ??= message;
  return badRequest(errors[0].message, ERROR_CODES.VALIDATION_ERROR, { fieldErrors });
};

/** Saves a whole settings set. Repeating what is saved writes nothing and logs nothing. */
const saveSettings = async ({ req, body }) => {
  const revision = body?.revision;
  if (!Number.isInteger(revision) || revision < 0) throw conflict(CONFLICT);
  const { value, errors } = readSettingsInput(body);
  if (errors.length) throw validationError(errors);

  await runInTransaction(
    async (session) => {
      const current = await Settings.findById(SETTINGS_ID).session(session).lean();
      if ((current?.revision ?? 0) !== revision) throw conflict(CONFLICT);
      const before = plain(current);
      if (current && same(before, value)) return;
      const fields = { ...value, updatedBy: req.user.userId };
      const saved = current
        ? await Settings.findOneAndUpdate({ _id: SETTINGS_ID, revision }, { $set: fields, $inc: { revision: 1 } }, { returnDocument: "after", runValidators: true, session }).lean()
        : (await Settings.create([{ _id: SETTINGS_ID, ...fields, revision: 1 }], { session }))[0].toObject();
      if (!saved) throw conflict(CONFLICT);
      await logSettingsChanged({ req, before, after: saved, session });
    },
    { required: true }
  ).catch((error) => {
    // Two first saves racing to create the record: the loser reloads like any other conflict.
    if (error?.code === 11000) throw conflict(CONFLICT);
    throw error;
  });
  return settingsView();
};

module.exports = { settingsView, saveSettings };
