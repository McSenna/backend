"use strict";

// Saves a reviewed masterlist import. The whole pipeline and the duplicate
// check run again against the database as it is now, so a resident someone
// else added since the review is not inserted twice. Rows go in together in one
// transaction, in chunks; a second click or a retried request cannot insert
// again, because only one request can move the preview from ready to saving.
// Existing residents are never changed.

const crypto = require("crypto");
const MasterResident = require("../../models/MasterResident");
const AppError = require("../../utils/AppError");
const { HTTP_STATUS, ERROR_CODES } = require("../../utils/errorCodes");
const { RESIDENCY } = require("../../config/residency");
const { IMPORT_CONFIG } = require("./import/config");
const { rowsToAdd } = require("./import/pipeline");
const { readDecisions } = require("./import/reviewShape");
const store = require("./import/previewStore");
const { analyze, todayInManila } = require("./masterResidentFileImport");
const { generateMasterResidentIds } = require("./masterResidentPayload");
const { assertIdentityEnforcement } = require("./residentIdentityReadiness");

const outOfDate = (message) => new AppError(message, HTTP_STATUS.CONFLICT, ERROR_CODES.IMPORT_OUT_OF_DATE);

const buildRecords = async (rows, { adminId, batchId, fileName }) => {
  const ids = await generateMasterResidentIds(rows.length);
  const importedAt = new Date();
  return rows.map(({ value }, index) => new MasterResident({
    masterResidentId: ids[index],
    firstName: value.firstName, middleName: value.middleName, lastName: value.lastName, suffix: value.suffix,
    dateOfBirth: new Date(`${value.dateOfBirth}T00:00:00.000Z`),
    sex: value.sex, civilStatus: value.civilStatus, barangay: RESIDENCY.barangay, address: value.address, role: "resident",
    createdBy: adminId, updatedBy: adminId,
    source: "import", importBatchId: batchId, importedBy: adminId, importedAt, importFileName: fileName || null,
  }));
};

const insertAll = async (previewId, docs) => {
  const session = await MasterResident.startSession();
  try {
    await session.withTransaction(async () => {
      for (let start = 0; start < docs.length; start += IMPORT_CONFIG.commitChunkSize) {
        await MasterResident.insertMany(docs.slice(start, start + IMPORT_CONFIG.commitChunkSize), { ordered: true, session });
        await store.setProgress(previewId, Math.min(start + IMPORT_CONFIG.commitChunkSize, docs.length), docs.length);
      }
    });
  } finally {
    await session.endSession();
  }
};

const isDuplicateKey = (error) => error?.code === 11000 || error?.writeErrors?.some?.((entry) => entry.code === 11000);

/** One attempt: classify against the database now, then insert what may still be added. */
const attempt = async (preview, decisions, batchId, adminId) => {
  const result = await analyze(preview.sheets, { ...preview.options, decisions }, todayInManila());
  if (result.stage !== "review") throw outOfDate("This import needs another look. Review it again before adding residents.");
  const expected = new Set([...preview.reviewedReady, ...preview.reviewedPossible.filter((row) => decisions[row] === "add")]);
  const adding = rowsToAdd(result.rows).filter((row) => expected.has(row.rowNumber));
  const addingNumbers = new Set(adding.map((row) => row.rowNumber));
  const newlyFound = result.rows
    .filter((row) => expected.has(row.rowNumber) && !addingNumbers.has(row.rowNumber))
    .map(({ rowNumber, status, match, raw }) => ({ rowNumber, status, match, raw }));

  const docs = await buildRecords(adding, { adminId, batchId, fileName: preview.fileName });
  await store.setProgress(preview.previewId, 0, docs.length);
  if (docs.length) await insertAll(preview.previewId, docs);

  const addedAnyway = adding.filter((row) => row.status === "possible").map((row, index) => ({
    rowNumber: row.rowNumber, reason: row.match.reason, matchedMasterResidentId: row.match.masterlistId,
    masterResidentId: docs[adding.indexOf(row)].masterResidentId,
  }));
  return { batchId, added: docs.length, notAdded: result.counts.total - docs.length, total: result.counts.total, counts: result.counts, newlyFound, addedAnyway };
};

// What a retried request gets back: counts and row numbers, no names or cells.
const storedCopy = (result) => ({
  ...result,
  newlyFound: result.newlyFound.map(({ rowNumber, status, match }) => ({ rowNumber, status, match: { kind: match?.kind, reason: match?.reason, masterlistId: match?.masterlistId, otherRow: match?.otherRow } })),
});

/**
 * Saves the import the admin reviewed (`version`) with their Skip / Add anyway
 * answers. A repeat of a saved import returns the first result.
 */
const commitImport = async ({ previewId, adminId, version, decisions: rawDecisions }) => {
  const current = await store.loadPreview(previewId, adminId, { withSheets: false });
  if (current.status === "saved") return { ...current.result, replayed: true };
  if (current.status === "saving") throw outOfDate("These residents are already being added.");
  if (current.version !== version) throw outOfDate("The review changed. Check it again before adding residents.");

  await assertIdentityEnforcement();
  const preview = await store.claimForSaving(previewId, adminId, version);
  if (!preview) return commitImport({ previewId, adminId, version: -1, decisions: rawDecisions });

  const decisions = readDecisions(rawDecisions);
  const batchId = `IMP-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
  try {
    let result;
    try {
      result = await attempt(preview, decisions, batchId, adminId);
    } catch (error) {
      // Someone saved the same resident at the same moment: check again once, then give up.
      if (!isDuplicateKey(error)) throw error;
      result = await attempt(preview, decisions, batchId, adminId);
    }
    await store.markSaved(previewId, storedCopy(result));
    return result;
  } catch (error) {
    await store.releaseAfterFailure(previewId);
    throw error;
  }
};

module.exports = { commitImport };
