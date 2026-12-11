"use strict";

// Builds XLSX and PDF fixtures in memory, so binary files never sit in the repo.

const XLSX = require("xlsx");

/** sheets: { name: rows }, where a Date in a row becomes a real date cell. */
const xlsxBuffer = (sheets, { hidden = [] } = {}) => {
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: "m/d/yy" });
    XLSX.utils.book_append_sheet(workbook, sheet, name);
  }
  workbook.Workbook = { Sheets: workbook.SheetNames.map((name) => ({ name, Hidden: hidden.includes(name) ? 1 : 0 })) };
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
};

const escapePdf = (text) => text.replace(/[\\()]/g, (mark) => `\\${mark}`);

/**
 * A one-page PDF table: each row is an array of cells, each cell drawn at its
 * own column position as table exports do. No rows gives a page with no text, like a scan.
 */
const pdfBuffer = (rows) => {
  const cell = (text, column, row) => `1 0 0 1 ${30 + column * 90} ${800 - row * 16} Tm (${escapePdf(String(text))}) Tj`;
  const content = rows.length
    ? `BT /F1 8 Tf ${rows.flatMap((cells, row) => cells.map((text, column) => cell(text, column, row))).join(" ")} ET`
    : "0 0 1 rg 40 700 200 50 re f";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = Buffer.byteLength(body);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
};

module.exports = { xlsxBuffer, pdfBuffer };
