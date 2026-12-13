"use strict";

// What a doctor reads of the submitted pre-consultations. The list carries only
// the Yes / No / Not sure answers; the typed details come one form at a time,
// when it is opened.

const PreConsultation = require("../../models/PreConsultation");
const User = require("../../models/User");
const { PRE_CONSULTATION_QUESTIONS } = require("../../config/preConsultation");
const { notFound } = require("../../utils/AppError");
const { escapeRegex } = require("../../utils/escapeRegex");
const { assertValidObjectId } = require("../../utils/objectId");
const { computeAgeYears } = require("../../utils/priorityQueue");

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const MAX_PAGE = 10000;
const SEARCH_MAX_LENGTH = 120;
// completedAt and updatedAt of a first save are written moments apart.
const SAME_SAVE_MS = 60 * 1000;

const FILTERS = Object.freeze({
  all: {},
  conditions: { "medicalHistory.answer": "yes" },
  medicines: { "currentMedications.answer": "yes" },
  allergies: { "allergies.answer": "yes" },
  unsure: { $or: PRE_CONSULTATION_QUESTIONS.map((key) => ({ [`${key}.answer`]: "unsure" })) },
});

const PATIENT_FIELDS = "fullname gender dateOfBirth";

const readQuery = (criteria = {}) => ({
  filter: Object.hasOwn(FILTERS, criteria.filter) ? criteria.filter : "all",
  page: Math.min(MAX_PAGE, Math.max(1, Number.parseInt(criteria.page, 10) || 1)),
  limit: Math.min(MAX_LIMIT, Math.max(1, Number.parseInt(criteria.limit, 10) || DEFAULT_LIMIT)),
  words: typeof criteria.search === "string" ? criteria.search.trim().slice(0, SEARCH_MAX_LENGTH).split(/\s+/).filter(Boolean) : [],
});

// Every word must be in the name, so "reyes ana" finds "Ana Reyes".
const nameMatch = (words) =>
  words.length > 0 ? { $and: words.map((word) => ({ "account.fullname": new RegExp(escapeRegex(word), "i") })) } : {};

const patientOf = (account) => ({
  patientName: account.fullname,
  sex: account.gender || null,
  age: computeAgeYears(account.dateOfBirth),
});

const rowOf = (form) => ({
  _id: String(form._id),
  ...patientOf(form.account),
  submittedAt: form.completedAt,
  answers: Object.fromEntries(PRE_CONSULTATION_QUESTIONS.map((key) => [key, form[key].answer])),
});

/** One page of forms, newest first, with how many of the searched forms each filter holds. */
const searchPreConsultations = async (criteria) => {
  const { filter, page, limit, words } = readQuery(criteria);
  const answersOnly = Object.fromEntries(PRE_CONSULTATION_QUESTIONS.map((key) => [`${key}.answer`, 1]));
  const countOf = (key) => [{ $match: FILTERS[key] }, { $count: "count" }];

  const [result] = await PreConsultation.aggregate([
    {
      $lookup: {
        from: User.collection.name,
        localField: "resident",
        foreignField: "_id",
        pipeline: [{ $project: { _id: 0, role: 1, fullname: 1, gender: 1, dateOfBirth: 1 } }],
        as: "account",
      },
    },
    { $unwind: "$account" },
    { $match: { "account.role": "resident", ...nameMatch(words) } },
    { $project: { completedAt: 1, account: 1, ...answersOnly } },
    {
      $facet: {
        rows: [{ $match: FILTERS[filter] }, { $sort: { completedAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
        ...Object.fromEntries(Object.keys(FILTERS).map((key) => [key, countOf(key)])),
      },
    },
  ]);

  const counts = Object.fromEntries(Object.keys(FILTERS).map((key) => [key, result[key][0]?.count ?? 0]));
  return { filter, page, limit, total: counts[filter], counts, rows: result.rows.map(rowOf) };
};

/** One form in full, or a 404 when it is gone or its account is not a resident's. */
const readPreConsultationEntry = async (id) => {
  const form = await PreConsultation.findById(assertValidObjectId(id, "pre-consultation")).lean();
  const account = form && (await User.findOne({ _id: form.resident, role: "resident" }).select(PATIENT_FIELDS).lean());
  if (!account) throw notFound("This pre-consultation is no longer available.");

  return {
    _id: String(form._id),
    ...patientOf(account),
    submittedAt: form.completedAt,
    updatedAt: form.updatedAt - form.completedAt > SAME_SAVE_MS ? form.updatedAt : null,
    ...Object.fromEntries(
      PRE_CONSULTATION_QUESTIONS.map((key) => [key, { answer: form[key].answer, details: form[key].details ?? "" }])
    ),
  };
};

module.exports = { searchPreConsultations, readPreConsultationEntry };
