"use strict";

// Test helper: a fixture through every pure step, as the preview endpoint runs it.

const fs = require("fs");
const path = require("path");
const { parseFile } = require("../../../services/masterList/import/parseFile");
const { analyzeSheet, prepareRows, applyDecisions, summarize } = require("../../../services/masterList/import/pipeline");
const { matchMasterlist } = require("../../../services/masterList/import/dedupe");

const TODAY = "2026-12-11";

const fixtureFile = (name) => ({ originalname: name, buffer: fs.readFileSync(path.join(__dirname, name)) });

const runTable = (table, { existing = [], dateOrder = "", overrides = {}, decisions = {} } = {}) => {
  const sheet = analyzeSheet(table, overrides);
  if (sheet.error || sheet.mapping.needsColumns) return { sheet };
  const { rows, dateFormat } = prepareRows({ table, headerIndex: sheet.headerIndex, headers: sheet.headers, columns: sheet.mapping.columns, today: TODAY, dateOrder });
  matchMasterlist(rows, existing);
  applyDecisions(rows, decisions);
  return { sheet, rows, dateFormat, counts: summarize(rows) };
};

const runFixture = async (name, options) => {
  const { sheets } = await parseFile(fixtureFile(name));
  return runTable(sheets[0].table, options);
};

const byRow = (rows) => Object.fromEntries(rows.map((row) => [row.rowNumber, row]));

module.exports = { TODAY, fixtureFile, runTable, runFixture, byRow };
