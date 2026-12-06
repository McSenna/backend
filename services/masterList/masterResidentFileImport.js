"use strict";

const { parse } = require("csv-parse/sync");
const XLSX = require("xlsx");
const pdfParse = require("pdf-parse");
const MasterResident = require("../../models/MasterResident");
const { residentIdentityKey } = require("./residentIdentity");
const { RESIDENCY } = require("../../config/residency");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 7000;
const TARGET_FIELDS = ["masterResidentId","firstName","middleName","lastName","suffix","dateOfBirth","sex","civilStatus","barangay","address","role","purok","street"];

const normalizeHeader = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const aliases = {
  masterResidentId: ["masterresidentid","residentid","recordid","id"],
  firstName: ["firstname","givenname","fname"], middleName: ["middlename","mname"],
  lastName: ["lastname","surname","familyname","lname"], suffix: ["suffix"],
  dateOfBirth: ["dateofbirth","birthdate","dob","birthday"], sex: ["sex","gender"],
  civilStatus: ["civilstatus","maritalstatus","marital"], barangay: ["barangay"],
  address: ["address","homeaddress","completeaddress"], purok: ["purok","zone"], street: ["street","sitio","streetorsitio"],
  role: ["role","residentrole","classification"]
};

const guessMapping = (headers) => Object.fromEntries(headers.map((header) => {
  const key = normalizeHeader(header);
  const target = Object.entries(aliases).find(([, names]) => names.includes(key));
  return [header, target ? target[0] : ""];
}));

const applyMapping = (rows, mapping) => rows.map((row) => {
  const out = {};
  for (const [source, target] of Object.entries(mapping || {})) {
    if (!target || !TARGET_FIELDS.includes(target) || row[source] === undefined) continue;
    out[target] = String(row[source] ?? "").trim();
  }
  if (!out.address) {
    const address = [out.purok, out.street].filter(Boolean).join(", ");
    if (address) out.address = address;
  }
  return out;
});

const parseCsv = (buffer) => parse(buffer, { columns: true, bom: true, skip_empty_lines: true, relax_column_count: true });

const parseXlsx = (buffer) => {
  const workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) throw new Error("The workbook does not contain any worksheets.");
  const sheet = workbook.Sheets[sheetName];
  return XLSX.utils.sheet_to_json(sheet, { defval: "", raw: false });
};

const parsePdf = async (buffer) => {
  const result = await pdfParse(buffer);
  const text = String(result.text || "").replace(/\r/g, "");
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  if (!lines.length) throw new Error("The PDF has no readable text. Scanned image PDFs are not supported; export it as CSV/XLSX or type the records manually.");

  const headerLine = lines.find((line) => /(?:first|given).*name/i.test(line) && /(?:last|surname).*name/i.test(line));
  if (!headerLine) throw new Error("Reliable table extraction was not possible: no resident table header was found. Convert the PDF to a CSV/XLSX table or enter the records manually.");

  const candidates = ["tab", "double", "pipe", "comma"];
  const delimiterName = /\t/.test(headerLine) ? "tab" : /\s{2,}/.test(headerLine) ? "double" : /\|/.test(headerLine) ? "pipe" : /,/.test(headerLine) ? "comma" : "";
  if (!delimiterName) throw new Error("Reliable table extraction was not possible: the PDF table was not recognizable. Convert it to CSV/XLSX or enter the records manually.");
  const splitLine = (line) => delimiterName === "comma" ? line.split(/,(?=(?:[^\"]*\"[^\"]*\")*[^\"]*$)/).map((v) => v.replace(/^\"|\"$/g, "").trim()) : delimiterName === "tab" ? line.split(/\t/).map((v) => v.trim()).filter(Boolean) : delimiterName === "pipe" ? line.split(/\|/).map((v) => v.trim()).filter(Boolean) : line.split(/\s{2,}/).map((v) => v.trim()).filter(Boolean);
  const headers = splitLine(headerLine);
  const rows = lines.slice(lines.indexOf(headerLine) + 1).map(splitLine).filter((values) => values.length >= 2).map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ""])));
  if (!rows.length) throw new Error("No resident rows were found below the PDF table header.");
  return rows;
};

const detectFormat = (file) => {
  const name = String(file.originalname || "").toLowerCase();
  if (/\.csv$/.test(name) || file.mimetype === "text/csv") return "csv";
  if (/\.xlsx?$/.test(name) || /spreadsheet|excel/.test(file.mimetype || "")) return "xlsx";
  if (/\.pdf$/.test(name) || file.mimetype === "application/pdf") return "pdf";
  return "";
};

const previewImportFile = async (file, suppliedMapping) => {
  if (!file) throw badRequest("Choose a CSV, PDF, or Excel file.", ERROR_CODES.VALIDATION_ERROR);
  if (file.size > MAX_BYTES) throw badRequest("The selected file exceeds the 5 MB limit.", ERROR_CODES.VALIDATION_ERROR);
  const format = detectFormat(file);
  if (!format) throw badRequest("Unsupported file type. Upload CSV, PDF, or Excel (.xls/.xlsx) files only.", ERROR_CODES.VALIDATION_ERROR);

  let rows;
  try {
    if (format === "csv") rows = parseCsv(file.buffer);
    else if (format === "xlsx") rows = parseXlsx(file.buffer);
    else rows = await parsePdf(file.buffer);
  } catch (error) {
    throw badRequest(error?.message || "The file could not be read.", ERROR_CODES.VALIDATION_ERROR);
  }
  if (!rows.length) throw badRequest("The file contains no resident rows.", ERROR_CODES.VALIDATION_ERROR);
  if (rows.length > MAX_ROWS) throw badRequest(`At most ${MAX_ROWS} resident rows can be imported at a time.`, ERROR_CODES.VALIDATION_ERROR);

  const headers = Object.keys(rows[0] || {});
  let mapping = guessMapping(headers);
  if (suppliedMapping && typeof suppliedMapping === "object") {
    mapping = { ...mapping, ...Object.fromEntries(Object.entries(suppliedMapping).filter(([key]) => headers.includes(key))) };
  }
  const records = applyMapping(rows, mapping);

  const seenIds = new Set();
  const seenKeys = new Set();
  const rowErrors = [];
  const duplicates = [];
  const identityKeys = [];
  const duplicateIndexes = new Set();
  const invalidIndexes = new Set();

  const existing = records.filter((record) => record.masterResidentId).map((record) => record.masterResidentId);
  const existingIds = new Set((await MasterResident.find({ masterResidentId: { $in: existing } }).select("masterResidentId").lean()).map((record) => record.masterResidentId));

  records.forEach((record, index) => {
    const row = index + 2;
    const fieldErrors = {};
    if (!record.firstName) fieldErrors.firstName = "First name is required";
    if (!record.lastName) fieldErrors.lastName = "Last name is required";
    if (!record.dateOfBirth) fieldErrors.dateOfBirth = "Date of birth is required";
    if (!record.sex) fieldErrors.sex = "Sex is required";
    if (!record.civilStatus) fieldErrors.civilStatus = "Civil status is required";
    if (!record.address) fieldErrors.address = "Address is required";
    if (!record.role) record.role = "resident";
    if (!record.barangay) record.barangay = RESIDENCY.barangay;

    if (record.masterResidentId) {
      if (seenIds.has(record.masterResidentId)) fieldErrors.masterResidentId = "Duplicate record ID in this file";
      seenIds.add(record.masterResidentId);
    }

    let identityKey = "";
    if (!Object.keys(fieldErrors).length && /^\d{4}-\d{2}-\d{2}$/.test(record.dateOfBirth)) {
      const date = new Date(`${record.dateOfBirth}T00:00:00.000Z`);
      if (!Number.isNaN(date.getTime())) {
        try { identityKey = residentIdentityKey({ ...record, dateOfBirth: date }); } catch (_) { fieldErrors.dateOfBirth = "Date of birth is invalid"; }
      } else fieldErrors.dateOfBirth = "Date of birth is invalid";
    }

    if (Object.keys(fieldErrors).length) {
      rowErrors.push({ row, fieldErrors });
      invalidIndexes.add(index);
    }

    if (record.masterResidentId && existingIds.has(record.masterResidentId)) {
      duplicates.push({ row, masterResidentId: record.masterResidentId, residentName: [record.lastName, record.firstName].filter(Boolean).join(", "), reason: "This record ID already exists on the master list." });
      duplicateIndexes.add(index);
    }

    if (identityKey) {
      identityKeys.push(identityKey);
      if (seenKeys.has(identityKey)) {
        duplicates.push({ row, masterResidentId: record.masterResidentId || "", residentName: [record.lastName, record.firstName].filter(Boolean).join(", "), reason: "This resident appears more than once in the file." });
        duplicateIndexes.add(index);
      }
      seenKeys.add(identityKey);
    }
  });

  const keyRows = await MasterResident.find({ identityKey: { $in: identityKeys } }).select("+identityKey").lean();
  const existingKeys = new Set(keyRows.map((record) => record.identityKey));
  records.forEach((record, index) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(record.dateOfBirth || "")) return;
    const date = new Date(`${record.dateOfBirth}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return;
    let identityKey;
    try { identityKey = residentIdentityKey({ ...record, dateOfBirth: date }); } catch (_) { return; }
    if (existingKeys.has(identityKey)) {
      duplicates.push({ row: index + 2, masterResidentId: record.masterResidentId || "", residentName: [record.lastName, record.firstName].filter(Boolean).join(", "), reason: "This resident is already on the master list." });
      duplicateIndexes.add(index);
    }
  });

  const eligibleRecords = records.filter((_record, index) => !invalidIndexes.has(index) && !duplicateIndexes.has(index));

  return { format, fileName: file.originalname, headers, mapping, records, eligibleRecords, rowErrors, duplicates, canImport: rowErrors.length === 0 && duplicates.length === 0 && eligibleRecords.length > 0 };
};

module.exports = { previewImportFile, MAX_BYTES, MAX_ROWS };
