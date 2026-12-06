"use strict";

// The ID type and number, taken from the server's read of the front (residents
// do not type them), and the typed details the ID is compared with. Shared by
// compare and register.

const { SUPPORTED_ID_TYPES } = require("../../config/idVerification");
const { ID_NUMBER_MAX } = require("../../config/idCheck");

const ID_TYPE_IDS = SUPPORTED_ID_TYPES.map((type) => type.id);
const ID_NUMBER_SHAPE = /^[A-Za-z0-9][A-Za-z0-9 -]*$/;

/**
 * The ID type and number found on the front, each "" when the read did not
 * find a usable one. Anything the app sends for them is ignored.
 */
const idDetailsFromRead = (read) => {
  const fields = read?.status === "read" ? (read.extraction?.fields ?? {}) : {};
  const idType = String(fields.idType?.value ?? "").trim();
  const idNumber = String(fields.idNumber?.value ?? "").trim();
  return {
    idType: ID_TYPE_IDS.includes(idType) ? idType : "",
    idNumber: idNumber.length <= ID_NUMBER_MAX && ID_NUMBER_SHAPE.test(idNumber) ? idNumber : "",
  };
};

/** "YYYY-MM-DD" from the date the form sent, or "" when it is not one. */
const birthDateKey = (value) => {
  const text = String(value ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
};

/** The typed details the matcher compares, from a register or compare body. */
const detailsFrom = (body) => ({
  firstName: String(body?.firstName ?? ""),
  middleName: String(body?.middleName ?? ""),
  lastName: String(body?.surname ?? body?.lastName ?? ""),
  suffix: String(body?.suffix ?? ""),
  birthDate: birthDateKey(body?.dateOfBirth ?? body?.birthdate),
});

module.exports = { idDetailsFromRead, detailsFrom, ID_TYPE_IDS };
