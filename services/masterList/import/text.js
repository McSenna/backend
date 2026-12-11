"use strict";

// Spreadsheet cells carry invisible characters (non-breaking spaces from web
// copies, zero-width marks from PDFs). They are removed before anything else
// reads the value, so " Juan" and "Juan" are the same text.

const INVISIBLE = /[​-‍⁠﻿­]/g;
const ODD_SPACES = /[   -   　\t\r\n]/g;
const CONTROL = /[\u0000-\u001F\u007F]/g;

const cleanText = (value) =>
  String(value ?? "")
    .normalize("NFC")
    .replace(INVISIBLE, "")
    .replace(ODD_SPACES, " ")
    .replace(CONTROL, "")
    .replace(/ {2,}/g, " ")
    .trim();

/** A cell is either text or a real spreadsheet date ({ date: "yyyy-mm-dd", text }). */
const cellText = (cell) => (cell && typeof cell === "object" ? cleanText(cell.text) : cleanText(cell));

const isEmptyRow = (cells) => !cells || cells.every((cell) => cellText(cell) === "");

module.exports = { cleanText, cellText, isEmptyRow };
