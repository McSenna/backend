"use strict";

// Request reading and response shaping for the import endpoints.

const { badRequest } = require("../../../utils/AppError");
const { ERROR_CODES } = require("../../../utils/errorCodes");
const { IMPORT_CONFIG, IMPORT_FIELDS } = require("./config");
const { ImportFileError } = require("./parseFile");

// The app shows its own words for each reason; these are for other API callers.
const FILE_MESSAGES = Object.freeze({
  unsupported_type: "This file type isn't supported. Use CSV, Excel or PDF.",
  too_large: "This file is larger than 5 MB.",
  too_many_rows: `This file has too many rows. The limit is ${IMPORT_CONFIG.maxRows.toLocaleString("en-US")}. Split it into smaller files.`,
  empty_file: "This file is empty.",
  no_header_row: "We couldn't find a header row. Put column names in the first row.",
  password_protected: "This file is password-protected. Remove the password and try again.",
  scanned_pdf: "This PDF is a scanned image, so its text can't be read. Export the list as Excel or CSV instead.",
  unreadable_file: "This file couldn't be read. Save it again as Excel or CSV and try again.",
});

const invalidFile = (reason, { rowCount } = {}) =>
  badRequest(FILE_MESSAGES[reason] || FILE_MESSAGES.unreadable_file, ERROR_CODES.IMPORT_FILE_INVALID, {
    reason: FILE_MESSAGES[reason] ? reason : "unreadable_file",
    ...(Number.isInteger(rowCount) ? { rowCount } : {}),
  });

/** A parse failure becomes the 400 the upload step shows; anything else passes through. */
const asFileError = (error) => (error instanceof ImportFileError ? invalidFile(error.code, error.details) : error);

const DATE_ORDERS = new Set(["", "monthFirst", "dayFirst"]);

const readOverrides = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter(([field, index]) => IMPORT_FIELDS.includes(field) && Number.isInteger(index) && index >= -1 && index < 500)
  );
};

const readDecisions = (value) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([row, choice]) => /^\d{1,6}$/.test(row) && (choice === "add" || choice === "skip")));
};

const readReviewOptions = (body = {}) => ({
  sheet: typeof body.sheet === "string" ? body.sheet : null,
  overrides: readOverrides(body.overrides),
  dateOrder: DATE_ORDERS.has(body.dateOrder) ? body.dateOrder : "",
  decisions: readDecisions(body.decisions),
});

/** What the review screen needs per row. Original cells go only with rows that may be skipped. */
const toClientRow = ({ rowNumber, status, value, issues, match, decision, raw }) => ({
  rowNumber,
  status,
  value: {
    lastName: value.lastName, firstName: value.firstName, middleName: value.middleName, suffix: value.suffix,
    dateOfBirth: value.dateOfBirth, sex: value.sex, civilStatus: value.civilStatus, purok: value.purok, street: value.street,
  },
  ...(issues.length ? { issues } : {}),
  ...(match ? { match } : {}),
  ...(decision ? { decision } : {}),
  ...(status !== "ready" ? { raw } : {}),
});

module.exports = { invalidFile, asFileError, readReviewOptions, readDecisions, toClientRow };
