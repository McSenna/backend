"use strict";

// Masterlist file import, Upload and Review. The file is parsed in memory and
// its cells kept in a short-lived preview; every review re-runs the pure
// pipeline (services/masterList/import) and checks duplicates against the
// database here, never by sending the masterlist to the browser. Read-only:
// saving lives in masterResidentImport.js.

const MasterResident = require("../../models/MasterResident");
const { calendarDayIn } = require("../../utils/businessCalendar");
const { parseFile } = require("./import/parseFile");
const { analyzeSheet, prepareRows, applyDecisions, summarize } = require("./import/pipeline");
const { matchMasterlist } = require("./import/dedupe");
const { keysOf } = require("./import/matchKeys");
const { purokOfAddress } = require("./import/values");
const { readReviewOptions, invalidFile, toClientRow } = require("./import/reviewShape");
const { createPreview, loadPreview, saveReview, discardPreview } = require("./import/previewStore");

const EXISTING_FIELDS = "masterResidentId firstName middleName lastName suffix dateOfBirth address isActive";

/** Active and inactive residents sharing a last name with a row that could still be added. */
const existingResidentsFor = async (rows) => {
  const lastKeys = [...new Set(rows.filter((row) => row.status === "ready").map((row) => keysOf(row.value).last))].filter(Boolean);
  if (!lastKeys.length) return [];
  const records = await MasterResident.find({ deletedAt: null, "matchKeys.lastName": { $in: lastKeys } }).select(EXISTING_FIELDS).lean();
  return records.map((record) => ({ ...record, dateOfBirth: record.dateOfBirth.toISOString().slice(0, 10), purok: purokOfAddress(record.address) }));
};

const sheetSummaries = (sheets) =>
  sheets.map(({ name, table }) => {
    const result = analyzeSheet(table);
    return { name, rowCount: result.rowCount ?? 0 };
  });

/**
 * One full pass for the chosen sheet and answers. Returns the stage to show:
 * pickSheet, needsColumns or review (with classified rows and counts).
 */
const analyze = async (sheets, options, today) => {
  const sheet = sheets.length === 1 ? sheets[0] : sheets.find((entry) => entry.name === options.sheet);
  if (!sheet) return { stage: "pickSheet", sheetList: sheetSummaries(sheets) };

  const analysis = analyzeSheet(sheet.table, options.overrides);
  if (analysis.error) throw invalidFile(analysis.error.code, { rowCount: analysis.error.rowCount });
  const base = { sheet: sheet.name, headers: analysis.headers, mapping: analysis.mapping };
  if (analysis.mapping.needsColumns) return { stage: "needsColumns", ...base };

  const { rows, dateFormat } = prepareRows({
    table: sheet.table, headerIndex: analysis.headerIndex, headers: analysis.headers,
    columns: analysis.mapping.columns, today, dateOrder: options.dateOrder,
  });
  matchMasterlist(rows, await existingResidentsFor(rows));
  applyDecisions(rows, options.decisions);
  return { stage: "review", ...base, rows, dateFormat, counts: summarize(rows) };
};

const todayInManila = () => calendarDayIn(new Date());

const reviewedRowsOf = (result) => ({
  reviewedReady: (result.rows || []).filter((row) => row.status === "ready").map((row) => row.rowNumber),
  reviewedPossible: (result.rows || []).filter((row) => row.status === "possible").map((row) => row.rowNumber),
});

const respond = (preview, version, result) => ({
  previewId: preview.previewId,
  version,
  fileName: preview.fileName,
  format: preview.format,
  sheetNames: preview.sheets.map((sheet) => sheet.name),
  stage: result.stage,
  ...(result.sheetList ? { sheetList: result.sheetList } : {}),
  ...(result.sheet !== undefined ? { sheet: result.sheet, headers: result.headers, mapping: result.mapping } : {}),
  ...(result.rows ? { dateFormat: result.dateFormat, counts: result.counts, rows: result.rows.map(toClientRow) } : {}),
});

const runAndSave = async (preview, options) => {
  const result = await analyze(preview.sheets, options, todayInManila());
  const version = await saveReview(preview.previewId, {
    options: { sheet: result.sheet ?? null, overrides: options.overrides, dateOrder: options.dateOrder },
    ...reviewedRowsOf(result),
  });
  return respond(preview, version, result);
};

/** Upload: parse, keep the cells for review, and run the first pass. */
const createImportPreview = async (file, adminId) => {
  const { format, sheets } = await parseFile(file);
  // A file with one sheet and no header is refused before anything is stored.
  if (sheets.length === 1) {
    const check = analyzeSheet(sheets[0].table);
    if (check.error) throw invalidFile(check.error.code, { rowCount: check.error.rowCount });
  }
  const preview = await createPreview({ adminId, fileName: file.originalname, format, sheets });
  return runAndSave(preview.toObject(), readReviewOptions({}));
};

/** Review again: another sheet, answers for missing columns, or another date order. */
const updateImportPreview = async (previewId, adminId, body) => {
  const preview = await loadPreview(previewId, adminId);
  return runAndSave(preview, readReviewOptions(body));
};

/** Save progress, polled by the app while "Adding residents 120 of 318" shows. */
const importStatus = async (previewId, adminId) => {
  const { status, progress } = await loadPreview(previewId, adminId, { withSheets: false });
  return { status, done: progress?.done ?? 0, total: progress?.total ?? 0 };
};

/** Closing the modal deletes the preview at once instead of waiting for it to expire. */
const discardImport = async (previewId, adminId) => {
  await discardPreview(previewId, adminId);
};

module.exports = { analyze, createImportPreview, updateImportPreview, importStatus, discardImport, existingResidentsFor, todayInManila };
