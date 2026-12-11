"use strict";

// Every tunable limit of the masterlist file import, in one place.

const IMPORT_CONFIG = Object.freeze({
  maxBytes: 5 * 1024 * 1024,
  maxRows: 7000,
  // Two-digit years up to this value are 2000s, the rest 1900s. null follows
  // the current year, so in 2026 "00" to "26" are 2000s and "27" to "99" 1900s.
  twoDigitYearPivot: null,
  minBirthYear: 1900,
  previewTtlMinutes: 30,
  // Used only when no value in the date column proves the order.
  defaultDateOrder: "monthFirst",
  // Rows scanned from the top of a sheet when looking for the header row.
  headerSearchRows: 20,
  commitChunkSize: 500,
});

const REQUIRED_FIELDS = Object.freeze(["lastName", "firstName", "dateOfBirth", "sex", "civilStatus", "purok"]);
const OPTIONAL_FIELDS = Object.freeze(["middleName", "suffix", "street"]);
const IMPORT_FIELDS = Object.freeze([...REQUIRED_FIELDS, ...OPTIONAL_FIELDS]);

const NAME_MAX = 50;
const SUFFIX_MAX = 20;
const ADDRESS_MAX = 255;

module.exports = { IMPORT_CONFIG, REQUIRED_FIELDS, OPTIONAL_FIELDS, IMPORT_FIELDS, NAME_MAX, SUFFIX_MAX, ADDRESS_MAX };
