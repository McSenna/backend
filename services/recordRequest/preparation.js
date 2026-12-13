"use strict";

// Builds and stores the PDF for a claimed, approved request. Called only by the
// delivery service after its claim, so it never runs before an approval.

const User = require("../../models/User");
const Dose = require("../../models/ImmunizationDose");
const VaccineSchedule = require("../../models/VaccineSchedule");
const { LIMITS, timing } = require("../../config/recordRequests");
const { loadScopeRecords } = require("./recordSelection");
const { buildRecordsPdf } = require("./pdf/buildRecordsPdf");
const { storeReleaseFile } = require("./releaseFile");
const logger = require("../../utils/logger");

const doseLabelFrom = (schedules, dose) => {
  const schedule = schedules.get(dose.scheduleVersion);
  const vaccine = schedule?.vaccines?.find((item) => item.doses?.some((entry) => entry.key === dose.doseKey));
  if (!vaccine) return dose.doseKey;
  const number = vaccine.doses.findIndex((entry) => entry.key === dose.doseKey) + 1;
  return `${vaccine.shortName || vaccine.name} dose ${number}`;
};

/** Administered doses for the babies whose program records are in the copy. */
const loadDoses = async (records) => {
  const babyIds = records.map((record) => record.immunizationBabyId?._id).filter(Boolean);
  if (babyIds.length === 0) return new Map();
  const doses = await Dose.find({ babyId: { $in: babyIds }, state: "administered" })
    .select("babyId doseKey scheduleVersion administeredOn facility")
    .sort({ administeredOn: 1 })
    .lean();
  const versions = [...new Set(doses.map((dose) => dose.scheduleVersion))];
  const schedules = new Map((await VaccineSchedule.find({ version: { $in: versions } }).lean()).map((item) => [item.version, item]));
  const byBaby = new Map();
  for (const dose of doses) {
    const key = String(dose.babyId);
    byBaby.set(key, [...(byBaby.get(key) || []), { label: doseLabelFrom(schedules, dose), administeredOn: dose.administeredOn, facility: dose.facility }]);
  }
  return byBaby;
};

const approvalOf = async (request) => {
  const decision = [...request.decisions].reverse().find((entry) => entry.outcome === "approved");
  const approver = decision ? await User.findById(decision.by).select("fullname").lean() : null;
  return { name: approver?.fullname || "Health center staff", role: decision?.byRole || "", at: decision?.at || request.approvedAt };
};

/** Returns { file: { pdf, recordCount } } or { code } when nothing could be prepared. */
const prepareFile = async (request, account) => {
  try {
    const records = await loadScopeRecords(request.resident, request.scope);
    if (records.length === 0) return { code: "NO_RECORDS" };
    if (records.length > LIMITS.maxRecords) return { code: "TOO_MANY_RECORDS" };

    const pdf = buildRecordsPdf({
      resident: { fullname: account.fullname, dateOfBirth: account.dateOfBirth },
      request,
      approval: await approvalOf(request),
      records,
      dosesByBaby: await loadDoses(records),
    });
    if (pdf.length > LIMITS.maxPdfBytes) return { code: "PDF_TOO_LARGE" };

    const expiresAt = new Date(new Date(request.approvedAt).getTime() + timing().releaseWindowMs);
    await storeReleaseFile({ requestId: request._id, pdf, recordCount: records.length, expiresAt });
    return { file: { pdf, recordCount: records.length } };
  } catch (error) {
    logger.error("Records copy could not be prepared", { errorName: error?.name });
    return { code: error?.code === "RELEASE_SECRET_MISSING" ? "RELEASE_SECRET_MISSING" : "PREPARE_FAILED" };
  }
};

module.exports = { prepareFile };
