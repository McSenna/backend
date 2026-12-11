"use strict";

// Masterlist import: reading CSV, XLSX and PDF files into sheets of cells.

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseFile } = require("../../services/masterList/import/parseFile");
const { xlsxBuffer, pdfBuffer } = require("../fixtures/masterlistImport/buildFiles");
const { runTable } = require("../fixtures/masterlistImport/runPipeline");

const HEADER = ["Last name", "First name", "Birthdate", "Sex", "Civil status", "Purok"];
const codeOf = async (file) => {
  try {
    await parseFile(file);
    return "parsed";
  } catch (error) {
    return error.code;
  }
};

test("XLSX: real date cells and serial numbers read without guessing", async () => {
  const buffer = xlsxBuffer({ Residents: [HEADER, ["Ramos", "Liza", new Date(Date.UTC(2002, 3, 20)), "F", "Single", 6], ["Villar", "Nestor", 37366, "M", "Married", "P4"]] });
  const { format, sheets } = await parseFile({ originalname: "P6-San-Jose.xlsx", buffer });
  assert.equal(format, "excel");
  assert.equal(sheets[0].name, "Residents");
  assert.equal(sheets[0].table[1][2].date, "2002-04-20");
  const { rows, dateFormat } = runTable(sheets[0].table);
  assert.deepEqual(rows.map((row) => row.value.dateOfBirth), ["2002-04-20", "2002-04-20"]);
  assert.equal(dateFormat.hasNumericDates, false);
});

test("XLSX: every visible sheet that has rows is offered; hidden and empty sheets are not", async () => {
  const buffer = xlsxBuffer({ Purok1: [HEADER, ["Ramos", "Liza", "4/20/02", "F", "Single", 1]], Notes: [[]], Old: [HEADER] }, { hidden: ["Old"] });
  const { sheets } = await parseFile({ originalname: "list.xlsx", buffer });
  assert.deepEqual(sheets.map((sheet) => sheet.name), ["Purok1"]);
});

test("CSV saved by Excel in Windows-1252 keeps ñ", async () => {
  const buffer = Buffer.concat([Buffer.from("Last name,First name\nPe", "latin1"), Buffer.from([0xf1]), Buffer.from("a,Rosa\n", "latin1")]);
  const { sheets } = await parseFile({ originalname: "list.csv", buffer });
  assert.equal(sheets[0].table[1][0], "Peña");
});

test("PDF table text becomes rows; a page with no text is a scan", async () => {
  const header = ["Last Name", "First Name", "Middle Name", "Date of Birth", "Sex", "Civil Status", "Purok"];
  const rows = [["Barangay 61 Maslog"], header, ["Ramos", "Liza", "Bueno", "4/20/02", "F", "Single", "6"], header, ["Villar", "Nestor", "", "3/5/1990", "M", "Married", "4"], ["Page 1 of 1"]];
  const { format, sheets } = await parseFile({ originalname: "list.pdf", buffer: pdfBuffer(rows) });
  assert.equal(format, "pdf");
  const result = runTable(sheets[0].table);
  assert.deepEqual(result.rows.map((row) => [row.value.lastName, row.value.middleName, row.value.dateOfBirth, row.value.purok]),
    [["Ramos", "Bueno", "2002-04-20", "Purok 6"], ["Villar", "", "1990-03-05", "Purok 4"]]);
  assert.equal(await codeOf({ originalname: "scan.pdf", buffer: pdfBuffer([]) }), "scanned_pdf");
});

test("file errors carry a code for the upload step", async () => {
  assert.equal(await codeOf({ originalname: "list.docx", buffer: Buffer.from("x") }), "unsupported_type");
  assert.equal(await codeOf({ originalname: "list.csv", buffer: Buffer.alloc(0) }), "empty_file");
  assert.equal(await codeOf({ originalname: "list.csv", buffer: Buffer.from("\n,,\n") }), "empty_file");
  assert.equal(await codeOf({ originalname: "big.csv", buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 65) }), "too_large");
  // SheetJS reads junk as plain text, so a broken workbook ends at "no header row" instead.
  const junk = await parseFile({ originalname: "broken.xlsx", buffer: Buffer.from("PK not really a workbook") });
  assert.equal(runTable(junk.sheets[0].table).sheet.error.code, "no_header_row");
});
