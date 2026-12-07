"use strict";

/**
 * How the patient appointment summary reads a visit. Pure, so the unit tests
 * load it without a database.
 *
 * Most services: the visit's medical record.
 * - Findings: the record's "Findings" field. Many visits leave it empty, because
 *   only "Assessment" is required, so the diagnosis and then the assessment stand
 *   in, and `source` says which field the text came from.
 * - Remarks: the record's "Recommendations" ("what the patient should do next").
 *   Staff-only "Notes" are never sent.
 *
 * Immunization: the vaccine doses recorded for the visit, which is where the
 * midwife writes what happened (the record only says the visit was documented).
 * - Findings: the vaccines given, with any reaction noted on them.
 * - Remarks: the doses' remarks, else the record's recommendations.
 */

const FINDINGS_FIELDS = ["findings", "diagnosis", "assessment"];

const textOf = (value) => (typeof value === "string" ? value.trim() : "");
const unique = (items) => [...new Set(items.filter(Boolean))];

/** `{ text, source }` from the first filled findings field, or null when none is. */
const findingsOf = (record) => {
  if (!record || typeof record !== "object") return null;
  const source = FINDINGS_FIELDS.find((field) => textOf(record[field]));
  return source ? { text: textOf(record[source]), source } : null;
};

const remarksOf = (record) => (record && typeof record === "object" ? textOf(record.recommendations) || null : null);

/** "version|dose key" to "Penta Dose 1", from the vaccine schedules the doses were given under. */
const doseLabelsOf = (schedules = []) => {
  const labels = new Map();
  schedules.forEach((schedule) =>
    (schedule.vaccines ?? []).forEach((vaccine) =>
      (vaccine.doses ?? []).forEach((dose) => {
        const name = textOf(vaccine.shortName) || textOf(vaccine.name);
        labels.set(`${schedule.version}|${dose.key}`, [name, textOf(dose.label)].filter(Boolean).join(" "));
      }),
    ),
  );
  return labels;
};

const doseLabel = (dose, labels) => labels.get(`${dose.scheduleVersion}|${dose.doseKey}`) || textOf(dose.doseKey);

/** The vaccines given at an immunization visit as findings, or null when none were recorded. */
const vaccineFindingsOf = (doses, labels) => {
  const given = unique((doses ?? []).map((dose) => doseLabel(dose, labels)));
  return given.length ? { text: given.join(", "), source: "vaccines" } : null;
};

const reactionsOf = (doses) => unique((doses ?? []).flatMap((dose) => [textOf(dose.immediateReaction), textOf(dose.aefi)]));

const doseRemarksOf = (doses) => unique((doses ?? []).map((dose) => textOf(dose.remarks))).join("; ") || null;

// In the visit's own order (the schedule's), not the order the database returns them.
const inVisitOrder = (doses, keys) => {
  const position = (dose) => {
    const index = (keys ?? []).indexOf(dose.doseKey);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  return [...(doses ?? [])].sort((a, b) => position(a) - position(b));
};

const presentVisit = (visit, labels = new Map()) => {
  const doses = inVisitOrder(visit.doses, visit.doseKeys);
  const vaccines = vaccineFindingsOf(doses, labels);
  return {
    id: String(visit.id),
    day: visit.day,
    service: visit.service,
    // Every listed visit is completed except immunization visits, which are listed in any open status.
    status: typeof visit.status === "string" && visit.status ? visit.status : "completed",
    hasRecord: Boolean(visit.record) || doses.length > 0,
    findings: vaccines ?? findingsOf(visit.record),
    reactions: reactionsOf(doses),
    remarks: doseRemarksOf(doses) ?? remarksOf(visit.record),
  };
};

/** One patient: who they are, how many visits, and each visit with its own findings and remarks. */
const presentPatient = (group, labels = new Map()) => ({
  key: String(group._id),
  name: textOf(group.name) || null,
  accountHolder: textOf(group.accountHolder) || null,
  count: group.count,
  visits: (group.visits ?? []).map((visit) => presentVisit(visit, labels)),
});

module.exports = { findingsOf, remarksOf, doseLabelsOf, vaccineFindingsOf, presentVisit, presentPatient, FINDINGS_FIELDS };
