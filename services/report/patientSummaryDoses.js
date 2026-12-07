"use strict";

// The immunization side of the patient summary: which open visits count, and the doses given at each.
const VaccineSchedule = require("../../models/VaccineSchedule");
const { TIMEZONE } = require("./historyQuery");
const { doseLabelsOf } = require("./patientSummaryRules");

// Visits that did not happen. An immunization appointment in any other status is listed.
const NOT_HELD = ["cancelled", "declined"];

/**
 * Completed appointments of every service, and every immunization appointment
 * that was not cancelled or declined, whatever its status (kape, 2026-12-07).
 * An immunization visit is closed only during an immunization session, and a
 * past one is never closed (services/immunization/appointmentSync.js), so its
 * status alone would hide visits that happened.
 */
const LISTED_VISITS = {
  $match: {
    $or: [{ status: "completed" }, { consultationType: "immunization", status: { $nin: NOT_HELD } }],
  },
};

// The doses given for this visit's planned vaccines. On an open visit only a dose given on or after
// the day it was booked counts, the same rule the immunization sync uses.
const DOSE_LOOKUP = {
  $lookup: {
    from: "immunizationdoses",
    let: { baby: "$immunizationBabyId", keys: { $ifNull: ["$immunizationDoseKeys", []] }, since: "$bookedOn", closed: { $eq: ["$status", "completed"] } },
    pipeline: [
      {
        $match: {
          state: "administered",
          administeredOn: { $type: "string", $ne: "" },
          $expr: {
            $and: [
              { $eq: ["$babyId", "$$baby"] },
              { $in: ["$doseKey", "$$keys"] },
              { $or: ["$$closed", { $gte: ["$administeredOn", "$$since"] }] },
            ],
          },
        },
      },
      { $project: { _id: 0, doseKey: 1, scheduleVersion: 1, remarks: 1, immediateReaction: 1, aefi: 1 } },
    ],
    as: "doses",
  },
};

const BOOKED_ON = { $dateToString: { format: "%Y-%m-%d", date: { $ifNull: ["$assignedAt", "$createdAt"] }, timezone: TIMEZONE } };

/** Vaccine names for the doses on this page, from the schedules they were given under. */
const doseLabelsFor = async (groups) => {
  const versions = [...new Set(groups.flatMap((group) => group.visits.flatMap((visit) => visit.doses.map((dose) => dose.scheduleVersion))))];
  if (versions.length === 0) return new Map();
  const schedules = await VaccineSchedule.find({ version: { $in: versions } }).select("version vaccines").lean();
  return doseLabelsOf(schedules);
};

module.exports = { LISTED_VISITS, BOOKED_ON, DOSE_LOOKUP, doseLabelsFor };
