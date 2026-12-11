"use strict";

// Uploaded file to sheets of cells, in memory only. Each cell is text, or a
// real spreadsheet date ({ date: "yyyy-mm-dd", text }) so date cells never go
// through text guessing. Failures carry a code the upload step words.

const { parse } = require("csv-parse/sync");
const XLSX = require("xlsx");
const { PDFParse, PasswordException } = require("pdf-parse");
const { IMPORT_CONFIG } = require("./config");
const { tableFromPages } = require("./pdfTable");
const { cleanText, isEmptyRow } = require("./text");

class ImportFileError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

const startsWith = (buffer, bytes) => bytes.every((byte, index) => buffer[index] === byte);

const formatOf = ({ originalname = "", buffer }) => {
  const name = originalname.toLowerCase();
  if (name.endsWith(".pdf") || startsWith(buffer, [0x25, 0x50, 0x44, 0x46])) return "pdf";
  if (/\.xlsx?$/.test(name)) return "excel";
  if (name.endsWith(".csv")) return "csv";
  return "";
};

// Excel on Windows saves CSV in the system code page, so "Peña" can arrive as one Latin-1 byte.
const decodeText = (buffer) => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch (_error) {
    return new TextDecoder("windows-1252").decode(buffer);
  }
};

const delimiterOf = (text) => {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || "";
  const counts = [",", ";", "\t"].map((mark) => [mark, firstLine.split(mark).length - 1]);
  return counts.sort((a, b) => b[1] - a[1])[0][1] > 0 ? counts[0][0] : ",";
};

const parseCsv = (buffer) => {
  const text = decodeText(buffer).replace(/^﻿/, "");
  const table = parse(text, { delimiter: delimiterOf(text), relax_column_count: true, relax_quotes: true, skip_empty_lines: false });
  return [{ name: "", table }];
};

const pad = (value) => String(value).padStart(2, "0");

const excelCell = (cell, date1904) => {
  if (!cell) return "";
  const text = cell.w ?? String(cell.v ?? "");
  if (cell.t === "n" && cell.z && XLSX.SSF.is_date(cell.z)) {
    const { y, m, d } = XLSX.SSF.parse_date_code(cell.v, { date1904 });
    return { date: `${y}-${pad(m)}-${pad(d)}`, text };
  }
  return text;
};

// Only cells that exist are read: a sheet's declared range can claim a million formatted rows.
const sheetTable = (sheet, date1904) => {
  const table = [];
  for (const address of Object.keys(sheet)) {
    if (address.startsWith("!")) continue;
    const { r, c } = XLSX.utils.decode_cell(address);
    (table[r] ||= [])[c] = excelCell(sheet[address], date1904);
  }
  return Array.from(table, (row) => Array.from(row || [], (cell) => cell ?? ""));
};

const parseExcel = (buffer) => {
  let workbook;
  try {
    workbook = XLSX.read(buffer, { type: "buffer", cellDates: false, cellNF: true, cellText: true });
  } catch (error) {
    if (/password|encrypt/i.test(String(error?.message))) throw new ImportFileError("password_protected");
    throw new ImportFileError("unreadable_file");
  }
  const date1904 = Boolean(workbook.Workbook?.WBProps?.date1904);
  const hidden = new Set((workbook.Workbook?.Sheets || []).filter((sheet) => sheet.Hidden).map((sheet) => sheet.name));
  return workbook.SheetNames.filter((name) => !hidden.has(name)).map((name) => ({ name, table: sheetTable(workbook.Sheets[name], date1904) }));
};

const parsePdf = async (buffer) => {
  const parser = new PDFParse({ data: new Uint8Array(buffer) });
  try {
    const document = await parser.load();
    const pages = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      pages.push(await (await document.getPage(number)).getTextContent());
    }
    if (!pages.some((page) => page.items.some((item) => cleanText(item.str)))) throw new ImportFileError("scanned_pdf");
    return [{ name: "", table: tableFromPages(pages) }];
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    if (error instanceof PasswordException || error?.name === "PasswordException") throw new ImportFileError("password_protected");
    throw new ImportFileError("unreadable_file");
  } finally {
    await parser.destroy();
  }
};

/** { format, sheets: [{ name, table }] } with empty sheets left out. */
const parseFile = async (file) => {
  if (!file?.buffer?.length) throw new ImportFileError("empty_file");
  if (file.buffer.length > IMPORT_CONFIG.maxBytes) throw new ImportFileError("too_large");
  const format = formatOf(file);
  if (!format) throw new ImportFileError("unsupported_type");
  let sheets;
  try {
    sheets = format === "csv" ? parseCsv(file.buffer) : format === "excel" ? parseExcel(file.buffer) : await parsePdf(file.buffer);
  } catch (error) {
    if (error instanceof ImportFileError) throw error;
    throw new ImportFileError("unreadable_file");
  }
  const filled = sheets.filter((sheet) => !sheet.table.every(isEmptyRow));
  if (!filled.length) throw new ImportFileError("empty_file");
  return { format, sheets: filled };
};

module.exports = { parseFile, ImportFileError };
