"use strict";

// One file row to one resident value plus the reasons it cannot be added.
// Issue codes are stable; the app owns the words shown for each.

const { NAME_MAX, SUFFIX_MAX, ADDRESS_MAX } = require("./config");
const { cellText } = require("./text");
const { normalizeNames } = require("./names");
const { readSex, readCivilStatus, readPurok, streetFor, addressOf } = require("./values");
const { resolveReading, birthDateIssue } = require("./dates");

const cellOf = (cells, index) => (index >= 0 ? cells[index] : "");
const textOf = (cells, index) => cellText(cellOf(cells, index));

const normalizeRow = (cells, columns, reading, dateFormat) => {
  const names = normalizeNames({
    lastName: textOf(cells, columns.lastName),
    firstName: textOf(cells, columns.firstName),
    middleName: textOf(cells, columns.middleName),
    suffix: textOf(cells, columns.suffix),
  });
  const purok = readPurok(textOf(cells, columns.purok));
  const street = purok.known ? streetFor({ purok: purok.purok, rest: purok.rest, street: textOf(cells, columns.street) }) : textOf(cells, columns.street);
  return {
    value: {
      ...names,
      dateOfBirth: resolveReading(reading, dateFormat),
      sex: readSex(textOf(cells, columns.sex)),
      civilStatus: readCivilStatus(textOf(cells, columns.civilStatus)),
      purok: purok.known ? purok.purok : "",
      street,
      address: purok.known ? addressOf({ purok: purok.purok, street }) : "",
    },
    purokReading: purok,
  };
};

const NAME_FIELDS = ["lastName", "firstName", "middleName"];

const validateRow = ({ value, purokReading }, cells, columns, reading, today) => {
  const issues = [];
  const raw = (field) => textOf(cells, columns[field]);
  const add = (code, field, withRaw = true) => issues.push({ code, field, ...(withRaw && raw(field) ? { rawValue: raw(field) } : {}) });

  if (!value.lastName) add("missing_last_name", "lastName", false);
  if (!value.firstName) add("missing_first_name", "firstName", false);
  for (const field of NAME_FIELDS) if (/\d/.test(value[field])) add("name_has_digits", field);
  for (const field of NAME_FIELDS) if (value[field].length > NAME_MAX) add("too_long", field, false);
  if (value.suffix.length > SUFFIX_MAX) add("too_long", "suffix", false);

  if (reading.kind === "empty") add("missing_dob", "dateOfBirth", false);
  else {
    const code = birthDateIssue(value.dateOfBirth, { today });
    if (code) add(code, "dateOfBirth", code !== "mixed_date_format");
  }

  if (!raw("sex")) add("missing_sex", "sex", false);
  else if (!value.sex) add("invalid_sex", "sex");
  if (!raw("civilStatus")) add("missing_civil_status", "civilStatus", false);
  else if (!value.civilStatus) add("invalid_civil_status", "civilStatus");

  if (purokReading.empty) add("missing_purok", "purok", false);
  else if (!purokReading.known) add("unknown_purok", "purok");
  else if (value.address.length > ADDRESS_MAX) add("too_long", "street", false);

  return issues;
};

module.exports = { normalizeRow, validateRow, textOf };
