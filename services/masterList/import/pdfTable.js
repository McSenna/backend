"use strict";

// A PDF has no table cells, only text drawn at positions. Text is grouped into
// lines by height on the page, split into cells where the horizontal gap is
// wider than a space, and each cell is placed under the header column it starts
// in, so an empty cell (no middle name) never shifts the cells after it.

const { cleanText } = require("./text");
const { detectHeaderRow } = require("./headers");

const SAME_LINE = 3;
// A gap wider than this share of the text height starts a new cell.
const CELL_GAP = 0.9;
const COLUMN_SLACK = 4;

const itemsOfPage = (content) =>
  content.items
    .filter((item) => typeof item.str === "string" && item.str.trim())
    .map((item) => ({ text: item.str, x: item.transform[4], y: item.transform[5], width: item.width, height: Math.abs(item.transform[3]) || 8 }));

const linesOf = (items) => {
  const lines = [];
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find((entry) => Math.abs(entry.y - item.y) <= SAME_LINE);
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.map((line) => line.items.sort((a, b) => a.x - b.x));
};

const cellsOf = (items) => {
  const cells = [];
  for (const item of items) {
    const last = cells[cells.length - 1];
    if (last && item.x - last.end <= item.height * CELL_GAP) {
      last.text += (item.x - last.end > 0.5 ? " " : "") + item.text;
      last.end = item.x + item.width;
    } else cells.push({ text: item.text, x: item.x, end: item.x + item.width });
  }
  return cells.map((cell) => ({ ...cell, text: cleanText(cell.text) }));
};

const alignTo = (starts, cells) => {
  const row = new Array(starts.length).fill("");
  for (const cell of cells) {
    let column = 0;
    starts.forEach((start, index) => { if (start <= cell.x + COLUMN_SLACK) column = index; });
    row[column] = row[column] ? `${row[column]} ${cell.text}` : cell.text;
  }
  return row;
};

/** Text pages (pdf.js getTextContent results) to one table of cells. */
const tableFromPages = (pages) => {
  const lines = pages.flatMap((content) => linesOf(itemsOfPage(content)).map(cellsOf));
  const headerIndex = detectHeaderRow(lines.map((cells) => cells.map((cell) => cell.text)));
  if (headerIndex < 0) return lines.map((cells) => cells.map((cell) => cell.text));
  const starts = lines[headerIndex].map((cell) => cell.x);
  // Below the header, a line with a single cell is a page number or footer, never a resident.
  return lines
    .filter((cells, index) => index <= headerIndex || cells.length > 1)
    .map((cells, index) => (index < headerIndex ? cells.map((cell) => cell.text) : alignTo(starts, cells)));
};

module.exports = { tableFromPages };
