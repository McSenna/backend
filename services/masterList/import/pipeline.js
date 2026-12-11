"use strict";

// The import pipeline, as pure functions over a parsed sheet:
//   analyzeSheet: header row + column matching
//   prepareRows:  normalize, read dates for the whole column, validate, dedupe in file
//   matchMasterlist (dedupe.js): exact and possible matches against residents
//   summarize:    counts that always add up to the file's non-empty rows
// The server runs the same steps at preview and again at commit.

const { IMPORT_CONFIG } = require("./config");
const { cellText, isEmptyRow } = require("./text");
const { detectHeaderRow, autoMapColumns } = require("./headers");
const { readDateCell, detectDateOrder } = require("./dates");
const { normalizeRow, validateRow, textOf } = require("./rows");
const { dedupeInFile } = require("./dedupe");

const rowKey = (cells) => (cells || []).map(cellText).join("\u0001").toLowerCase();

// Row numbers are the sheet's own line numbers (Excel's row labels), so an
// admin can go straight to a row when fixing the file. A header repeated further
// down (each page of a PDF table) is skipped like an empty row.
const dataRowsOf = (table, headerIndex) => {
  const headerKey = rowKey(table[headerIndex]);
  return table
    .map((cells, index) => ({ cells, rowNumber: index + 1 }))
    .slice(headerIndex + 1)
    .filter(({ cells }) => !isEmptyRow(cells) && rowKey(cells) !== headerKey);
};

/** Header row, column matches and the row count, or an error code the upload step shows. */
const analyzeSheet = (table, overrides = {}) => {
  if (!table.length || table.every(isEmptyRow)) return { error: { code: "empty_file" } };
  const headerIndex = detectHeaderRow(table);
  if (headerIndex < 0) return { error: { code: "no_header_row" } };
  const headers = (table[headerIndex] || []).map(cellText);
  const rowCount = dataRowsOf(table, headerIndex).length;
  if (rowCount === 0) return { error: { code: "empty_file" } };
  if (rowCount > IMPORT_CONFIG.maxRows) return { error: { code: "too_many_rows", rowCount } };
  return { headerIndex, headers, rowCount, mapping: autoMapColumns(headers, overrides) };
};

const sampleOf = (data, readings, rows, columns) => {
  const index = readings.findIndex((reading, i) => reading.kind === "parts" && /^\d{4}-/.test(rows[i].value.dateOfBirth));
  return index < 0 ? null : { raw: textOf(data[index].cells, columns.dateOfBirth), iso: rows[index].value.dateOfBirth };
};

/**
 * Every non-empty data row, normalized and classified as ready, duplicate (in
 * file) or notEligible. `dateOrder` is the admin's choice, or empty to detect.
 */
const prepareRows = ({ table, headerIndex, headers, columns, today, dateOrder }) => {
  const data = dataRowsOf(table, headerIndex);
  const readings = data.map(({ cells }) => readDateCell(columns.dateOfBirth >= 0 ? cells[columns.dateOfBirth] : "", { today }));
  const dateFormat = detectDateOrder(readings, dateOrder);

  const rows = data.map(({ cells, rowNumber }, index) => {
    const normalized = normalizeRow(cells, columns, readings[index], dateFormat);
    const issues = validateRow(normalized, cells, columns, readings[index], today);
    return {
      rowNumber,
      raw: headers.map((_header, column) => cellText(cells[column])),
      value: normalized.value,
      status: issues.length ? "notEligible" : "ready",
      issues,
    };
  });
  dedupeInFile(rows);
  return { rows, dateFormat: { ...dateFormat, sample: sampleOf(data, readings, rows, columns) } };
};

/** Keeps the admin's Skip / Add anyway answers for rows that are still possible matches. */
const applyDecisions = (rows, decisions = {}) => {
  for (const row of rows) {
    if (row.status !== "possible") { delete row.decision; continue; }
    row.decision = decisions[row.rowNumber] === "add" ? "add" : "skip";
  }
  return rows;
};

const summarize = (rows) => {
  const counts = { total: rows.length, ready: 0, duplicate: 0, possible: 0, possibleAdd: 0, notEligible: 0 };
  for (const row of rows) {
    counts[row.status] += 1;
    if (row.status === "possible" && row.decision === "add") counts.possibleAdd += 1;
  }
  counts.toAdd = counts.ready + counts.possibleAdd;
  counts.skipped = counts.total - counts.toAdd;
  return counts;
};

const rowsToAdd = (rows) => rows.filter((row) => row.status === "ready" || (row.status === "possible" && row.decision === "add"));

module.exports = { analyzeSheet, prepareRows, applyDecisions, summarize, rowsToAdd };
