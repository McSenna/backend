"use strict";

const User = require("../../models/User");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { escapeRegex } = require("../../utils/escapeRegex");
const { computeAgeYears } = require("../../utils/priorityQueue");

const LIMIT = 10;

/** Approved residents by name, with only what tells two people apart. */
const searchWalkInResidents = async (search, now = new Date()) => {
  const term = typeof search === "string" ? search.trim().slice(0, 80) : "";
  if (term.length < 2) throw badRequest("Type at least 2 letters of the name.", ERROR_CODES.VALIDATION_ERROR);
  const users = await User.find({
    role: "resident",
    status: { $in: ["approved", "active"] },
    fullname: { $regex: escapeRegex(term), $options: "i" },
  })
    .sort({ fullname: 1 })
    .limit(LIMIT)
    .select("fullname dateOfBirth")
    .lean();
  return users.map((user) => ({ id: String(user._id), name: user.fullname, age: computeAgeYears(user.dateOfBirth, now) }));
};

module.exports = { searchWalkInResidents };
