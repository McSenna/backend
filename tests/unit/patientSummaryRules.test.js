"use strict";

// Patient appointment summary: which record field is shown as findings, diagnosis, status and remarks.
const { diagnosisOf, doseLabelsOf, findingsOf, healthStatusOf, presentPatient, presentVisit, remarksOf } = require("../../services/report/patientSummaryRules");

let passed = 0;
let failed = 0;
const check = (name, condition, detail = "") => {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? `: ${detail}` : ""}`);
  }
};

console.log("\nFindings");
const full = findingsOf({ findings: " High blood pressure ", diagnosis: "Hypertension", assessment: "Seen" });
check("the Findings field comes first, trimmed", full?.text === "High blood pressure" && full.source === "findings", JSON.stringify(full));
const assessment = findingsOf({ findings: "  ", diagnosis: "Hypertension", assessment: "Normal visit" });
check("then the assessment, never the diagnosis (it has its own column)", assessment?.source === "assessment" && assessment.text === "Normal visit");
check("a diagnosis alone is not findings", findingsOf({ findings: "", diagnosis: "Hypertension", assessment: "" }) === null);
check("an empty record has no findings (null)", findingsOf({ findings: "", diagnosis: "", assessment: "" }) === null);
check("a visit without a record has no findings (null)", findingsOf(null) === null && findingsOf(undefined) === null);

console.log("\nDiagnosis and status");
check("the diagnosis, trimmed", diagnosisOf({ diagnosis: " Hypertension " }) === "Hypertension");
check("an empty or missing diagnosis is null", diagnosisOf({ diagnosis: " " }) === null && diagnosisOf(null) === null);
check("the saved patient status", healthStatusOf({ healthStatus: "for_monitoring", followUpRequired: true }) === "for_monitoring");
check("an older record's follow-up yes reads as Needs follow-up", healthStatusOf({ followUpRequired: true }) === "needs_follow_up");
check("follow-up no, an unknown value or no record is no status", healthStatusOf({ followUpRequired: false }) === null && healthStatusOf({ healthStatus: "bad" }) === null && healthStatusOf(null) === null);

console.log("\nRemarks");
check("remarks are the recommendations, trimmed", remarksOf({ recommendations: " For monitoring " }) === "For monitoring");
check("staff-only notes never stand in", remarksOf({ recommendations: "", notes: "Private note" }) === null);
check("no record means no remarks", remarksOf(null) === null);

console.log("\nOne patient");
const patient = presentPatient({
  _id: "resident:r1",
  name: " Test Patient ",
  accountHolder: null,
  count: 2,
  visits: [
    { id: "a1", day: "2026-01-16", service: "bp_checking", record: { findings: "High blood pressure", diagnosis: "Hypertension", healthStatus: "good", recommendations: "For monitoring" } },
    { id: "a2", day: "2026-01-23", service: "bp_checking", record: null },
  ],
});
check("the count and name are kept", patient.count === 2 && patient.name === "Test Patient" && patient.key === "resident:r1");
check("each date keeps its own findings and remarks", patient.visits[0].findings?.text === "High blood pressure" && patient.visits[0].remarks === "For monitoring");
check("each date keeps its own diagnosis and status", patient.visits[0].diagnosis === "Hypertension" && patient.visits[0].healthStatus === "good");
check("a visit with no record says so", patient.visits[1].hasRecord === false && patient.visits[1].findings === null && patient.visits[1].remarks === null && patient.visits[1].diagnosis === null && patient.visits[1].healthStatus === null);
check("no record text beyond findings and remarks is sent", !("record" in patient.visits[0]));
check("a missing name stays null", presentPatient({ _id: "x", name: "", count: 1, visits: [] }).name === null);

console.log("\nImmunization visits");
const labels = doseLabelsOf([{ version: "v1", vaccines: [{ shortName: "Penta", name: "Pentavalent", doses: [{ key: "penta-1", label: "Dose 1" }] }] }]);
check("dose labels name the vaccine and dose", labels.get("v1|penta-1") === "Penta Dose 1");
const shot = presentVisit({ id: "i1", day: "2026-02-12", service: "immunization", status: "confirmed", doseKeys: ["penta-1", "opv-1"], record: { assessment: "Immunization visit documented in the baby checklist." }, doses: [
  { doseKey: "opv-1", scheduleVersion: "v1", remarks: "Return in 4 weeks", immediateReaction: "Fever" },
  { doseKey: "penta-1", scheduleVersion: "v1", remarks: " Return in 4 weeks ", aefi: "Fever" },
] }, labels);
check("the vaccines given are the findings, in the visit's order, unknown labels fall back to the key", shot.findings?.text === "Penta Dose 1, opv-1" && shot.findings.source === "vaccines", JSON.stringify(shot.findings));
check("reactions and remarks are listed once each", shot.reactions.join() === "Fever" && shot.remarks === "Return in 4 weeks");
check("an open visit keeps its status", shot.status === "confirmed" && shot.hasRecord === true);
const documented = presentVisit({ id: "i2", day: "2026-02-12", service: "immunization", status: "completed", record: { assessment: "Seen", recommendations: "Next visit" }, doses: [] });
check("without doses the record is read as for any service", documented.findings?.source === "assessment" && documented.remarks === "Next visit" && documented.status === "completed");

console.log(`\nResults: ${passed} passed, ${failed} failed.`);
process.exit(failed > 0 ? 1 : 0);
