"use strict";

// The released copy: who it is for, what was asked and who approved it, then one
// section per record in the resident's own view (forResident: never the care
// team's notes or internal fields). Pure: the caller loads everything first.

const { createFlow } = require("./pdfFlow");
const { forResident } = require("../../medicalRecord/residentRecordView");
const { getServiceFields } = require("../../../config/medicalRecordFields");
const { HEALTH_STATUS_OPTIONS } = require("../../../config/medicalRecordFields/healthStatus");
const { getCategory } = require("../../../config/consultationCategories");
const { PURPOSES } = require("../../../config/recordRequests");
const { HEALTH_CENTER_NAME } = require("../../../config/healthCenter");

const ROLE_WORDS = Object.freeze({ doctor: "Doctor", midwife: "Midwife", bhw: "Barangay health worker", admin: "Administrator" });

const formatDate = (value) => {
  if (!value) return "";
  const date = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00+08:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-PH", { timeZone: "Asia/Manila", day: "numeric", month: "short", year: "numeric" });
};

const serviceLabel = (key) => getCategory(key)?.label ?? "Health center visit";

const fieldValue = (field, raw) => {
  if (raw === null || raw === undefined || raw === "") return "";
  if (field.type === "boolean") return raw ? "Yes" : "No";
  if (field.type === "date") return formatDate(raw);
  if (field.type === "select") return field.options?.find((option) => option.value === raw)?.label ?? String(raw);
  if (typeof raw === "object") return "";
  return field.unit ? `${raw} ${field.unit}` : String(raw);
};

const scopeText = (scope) => {
  const dates = scope.mode === "range" ? `${formatDate(scope.from)} to ${formatDate(scope.to)}` : "All dates";
  const services = scope.services?.length ? scope.services.map(serviceLabel).join(", ") : "All services";
  return { dates, services };
};

const drawRecord = (flow, rawRecord, dosesByBaby) => {
  const record = forResident(rawRecord);
  const baby = record.immunizationBabyId && typeof record.immunizationBabyId === "object" ? record.immunizationBabyId : null;
  flow.heading(`${formatDate(record.completedAt)}  ·  ${serviceLabel(record.serviceType)}`);

  if (baby) {
    flow.field("Child", baby.name);
    flow.field("Date of birth", formatDate(baby.dateOfBirth));
  }
  if (record.provider?.fullname) {
    flow.field("Seen by", `${record.provider.fullname}${ROLE_WORDS[record.provider.role] ? `, ${ROLE_WORDS[record.provider.role]}` : ""}`);
  } else if (record.providerName) {
    flow.field("Seen by", record.providerName);
  }
  flow.field("Patient status", HEALTH_STATUS_OPTIONS.find((option) => option.value === record.healthStatus)?.label);
  flow.field("Reason for visit", record.visitReason);
  flow.field("Assessment", record.assessment);
  flow.field("Findings", record.findings);
  flow.field("Diagnosis", record.diagnosis);
  flow.field("Recommendations", record.recommendations);

  const details = record.serviceDetails || {};
  for (const field of getServiceFields(record.serviceType)) {
    flow.field(field.label, fieldValue(field, details[field.key]));
  }
  for (const item of record.itemsGiven || []) {
    flow.field("Medicine given", `${item.itemName}${item.specification ? ` ${item.specification}` : ""}, ${item.quantity} ${item.unit}`);
  }
  flow.field("Follow-up date", formatDate(record.followUpDate));

  for (const dose of baby ? dosesByBaby.get(String(baby._id)) || [] : []) {
    flow.field("Dose given", `${dose.label}, ${formatDate(dose.administeredOn)}${dose.facility ? `, ${dose.facility}` : ""}`);
  }
  flow.space(6);
};

/**
 * @param {object} input
 * @param {{fullname: string, dateOfBirth?: Date}} input.resident
 * @param {{_id: unknown, scope: object, purpose: string}} input.request
 * @param {{name: string, role: string, at: Date}} input.approval
 * @param {object[]} input.records
 * @param {Map<string, {label: string, administeredOn: string, facility?: string}[]>} [input.dosesByBaby]
 * @param {Date} [input.generatedAt]
 */
const buildRecordsPdf = ({ resident, request, approval, records, dosesByBaby = new Map(), generatedAt = new Date() }) => {
  const flow = createFlow({ footer: `Confidential health information for ${resident.fullname}. Do not share without their consent.` });
  const { dates, services } = scopeText(request.scope);
  const reference = String(request._id).slice(-8).toUpperCase();

  flow.title("Copy of medical records");
  flow.subtitle(`${HEALTH_CENTER_NAME}, Barangay Maslog. Prepared through MaslogCare.`);

  flow.heading("Patient");
  flow.field("Name", resident.fullname);
  flow.field("Date of birth", formatDate(resident.dateOfBirth));

  flow.heading("Request");
  flow.field("Reference", reference);
  flow.field("Purpose", PURPOSES.find((purpose) => purpose.value === request.purpose)?.label);
  flow.field("Dates covered", dates);
  flow.field("Services covered", services);
  flow.field("Approved by", `${approval.name}, ${ROLE_WORDS[approval.role] ?? approval.role}, ${formatDate(approval.at)}`);
  flow.field("Prepared on", formatDate(generatedAt));
  flow.field("Records included", String(records.length));

  for (const record of records) drawRecord(flow, record, dosesByBaby);

  flow.space(8);
  flow.paragraph(
    "This copy shows the records on file at the health center on the date it was prepared. Ask the health center if anything looks wrong or missing.",
    { size: 9, color: "#5B6478" }
  );
  return flow.toBuffer(`Medical records ${reference}`);
};

module.exports = { buildRecordsPdf, formatDate };
