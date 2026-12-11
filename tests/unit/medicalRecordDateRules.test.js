"use strict";

const { validateMedicalRecordInput } = require("../../utils/medicalRecordValidation");

let passed = 0;
let failed = 0;
const check = (name, condition, detail = "") => {
  if (condition) passed += 1;
  else failed += 1;
  console.log(`  ${condition ? "PASS" : "FAIL"}  ${name}${condition || !detail ? "" : ` — ${detail}`}`);
};

const bp = (recheckDate) => ({ assessment: "Seen", healthStatus: "good", serviceDetails: { systolic: 120, diastolic: 80, recheckDate } });

const early = validateMedicalRecordInput("bp_checking", bp("2024-03-01"), { visitDay: "2024-03-15" });
check("a recheck before the visit is refused", early.errors.includes("Recheck date cannot be before the visit date."), early.errors.join(" | "));

const later = validateMedicalRecordInput("bp_checking", bp("2024-04-01"), { visitDay: "2024-03-15" });
check("a recheck after an old visit is accepted, even though it is in the past", later.ok, later.errors.join(" | "));

const sameDay = validateMedicalRecordInput("bp_checking", bp("2024-03-15"), { visitDay: "2024-03-15" });
check("a recheck on the visit day is accepted", sameDay.ok, sameDay.errors.join(" | "));

const noContext = validateMedicalRecordInput("bp_checking", bp("2001-01-01"));
check("without a visit day the after-visit rule is not applied", noContext.ok, noContext.errors.join(" | "));

const futureDose = validateMedicalRecordInput("immunization", { assessment: "Given", serviceDetails: { administrationDate: "2999-01-01" } });
check("a dose given in the future is refused", futureDose.errors.includes("Date administered cannot be in the future."), futureDose.errors.join(" | "));

const followUp = validateMedicalRecordInput(
  "bp_checking",
  { ...bp(""), healthStatus: "for_monitoring", followUpDate: "2024-01-01" },
  { visitDay: "2024-03-15" }
);
check("a follow-up before the visit is refused", followUp.errors.includes("Follow-up date cannot be before the visit date."), followUp.errors.join(" | "));

const unusedFollowUp = validateMedicalRecordInput(
  "bp_checking",
  { ...bp(""), healthStatus: "good", followUpDate: "2024-01-01" },
  { visitDay: "2024-03-15" }
);
check("a follow-up date is ignored when no follow-up is needed", unusedFollowUp.ok && unusedFollowUp.value.followUpDate === null, unusedFollowUp.errors.join(" | "));

const watched = validateMedicalRecordInput("bp_checking", { ...bp(""), healthStatus: "needs_follow_up", followUpDate: "2024-04-01" }, { visitDay: "2024-03-15" });
check("a follow-up status keeps its date and marks follow-up as required", watched.ok && watched.value.followUpRequired === true && watched.value.followUpDate instanceof Date, watched.errors.join(" | "));

const good = validateMedicalRecordInput("bp_checking", bp(""));
check("Good does not mark follow-up as required", good.ok && good.value.followUpRequired === false && good.value.healthStatus === "good", good.errors.join(" | "));

const noStatus = validateMedicalRecordInput("bp_checking", { assessment: "Seen" });
check("a record without a status is refused", noStatus.errors.includes("Patient status is required."), noStatus.errors.join(" | "));

const oldSwitch = validateMedicalRecordInput("bp_checking", { assessment: "Seen", followUpRequired: true });
check("the old yes/no switch alone no longer saves", oldSwitch.errors.includes("Patient status is required."), oldSwitch.errors.join(" | "));

const offList = validateMedicalRecordInput("bp_checking", { assessment: "Seen", healthStatus: "critical" });
check("a status off the list is refused", offList.errors.includes("Patient status is not one of the available choices."), offList.errors.join(" | "));

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
