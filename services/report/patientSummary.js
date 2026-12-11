"use strict";

const Appointment = require("../../models/Appointment");
const { historyPipeline } = require("./historyQuery");
const { BOOKED_ON, DOSE_LOOKUP, LISTED_VISITS, doseLabelsFor } = require("./patientSummaryDoses");
const { FINDINGS_FIELDS, presentPatient } = require("./patientSummaryRules");

const trimmed = (path) => ({ $trim: { input: { $ifNull: [path, ""] } } });
const filled = (path) => ({ $gt: [{ $strLenCP: trimmed(path) }, 0] });

/**
 * Who a visit was for. An immunization visit is the child's, so it is keyed by
 * the parent's account and the child's name; every other visit is the account
 * holder's own. Not by baby id: visits booked by hand carry no baby link, and
 * the same child must not split into two patients.
 */
const PATIENT_KEY = {
  $cond: [
    filled("$childName"),
    { $concat: ["child:", { $toString: "$resident" }, ":", { $toLower: trimmed("$childName") }] },
    { $concat: ["resident:", { $toString: "$resident" }] },
  ],
};

const ACCOUNT_LOOKUP = {
  $lookup: {
    from: "users",
    let: { id: "$resident" },
    pipeline: [{ $match: { $expr: { $eq: ["$_id", "$$id"] } } }, { $project: { fullname: 1 } }],
    as: "account",
  },
};

// Only the fields the summary reads. Archived records are left out, as on every other read.
const RECORD_LOOKUP = {
  $lookup: {
    from: "medicalrecords",
    let: { id: "$medicalRecord" },
    pipeline: [
      { $match: { $expr: { $eq: ["$_id", "$$id"] }, deletedAt: null } },
      { $project: { _id: 0, findings: 1, diagnosis: 1, assessment: 1, recommendations: 1, healthStatus: 1, followUpRequired: 1 } },
    ],
    as: "record",
  },
};

const HAS_FINDINGS = { $or: [{ $gt: [{ $size: "$doses" }, 0] }, ...FINDINGS_FIELDS.map((field) => filled(`$record.${field}`))] };

/** Listed visits matching the filters, one group per patient, each visit oldest first. */
const patientGroups = ({ from, to, category }) => [
  ...historyPipeline({ from, to, category }),
  LISTED_VISITS,
  { $addFields: { bookedOn: BOOKED_ON } },
  DOSE_LOOKUP,
  ACCOUNT_LOOKUP,
  RECORD_LOOKUP,
  {
    $project: {
      day: 1,
      reportAt: 1,
      status: 1,
      doses: 1,
      doseKeys: "$immunizationDoseKeys",
      service: "$consultationType",
      child: trimmed("$childName"),
      accountName: { $arrayElemAt: ["$account.fullname", 0] },
      record: { $arrayElemAt: ["$record", 0] },
      patientKey: PATIENT_KEY,
    },
  },
  { $sort: { reportAt: 1, _id: 1 } },
  {
    $group: {
      _id: "$patientKey",
      name: { $last: { $cond: [{ $gt: [{ $strLenCP: "$child" }, 0] }, "$child", "$accountName"] } },
      accountHolder: { $last: { $cond: [{ $gt: [{ $strLenCP: "$child" }, 0] }, "$accountName", null] } },
      count: { $sum: 1 },
      withoutFindings: { $sum: { $cond: [HAS_FINDINGS, 0, 1] } },
      visits: { $push: { id: "$_id", day: "$day", service: "$service", status: "$status", record: "$record", doses: "$doses", doseKeys: "$doseKeys" } },
    },
  },
  // Alphabetical, names not on record last; _id keeps ties stable across pages.
  { $addFields: { nameMissing: { $cond: [filled("$name"), 0, 1] }, sortName: { $toLower: { $ifNull: ["$name", ""] } } } },
];

const summaryOf = (facet) => {
  const totals = facet.summary[0] ?? { patients: 0, visits: 0, withoutFindings: 0 };
  return { patients: totals.patients, visits: totals.visits, withoutFindings: totals.withoutFindings };
};

/** One page of patients, alphabetical, with figures for everyone the filters match. */
const loadPatientSummaryPage = async ({ from, to, category, page, limit }) => {
  const [facet] = await Appointment.aggregate([
    ...patientGroups({ from, to, category }),
    {
      $facet: {
        summary: [{ $group: { _id: null, patients: { $sum: 1 }, visits: { $sum: "$count" }, withoutFindings: { $sum: "$withoutFindings" } } }],
        rows: [{ $sort: { nameMissing: 1, sortName: 1, _id: 1 } }, { $skip: (page - 1) * limit }, { $limit: limit }],
      },
    },
  ]);

  const summary = summaryOf(facet);
  const labels = await doseLabelsFor(facet.rows);
  return {
    summary,
    patients: facet.rows.map((group) => presentPatient(group, labels)),
    page,
    limit,
    total: summary.patients,
    totalPages: Math.max(1, Math.ceil(summary.patients / limit)),
  };
};

module.exports = { loadPatientSummaryPage };
