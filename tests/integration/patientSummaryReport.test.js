"use strict";

// The admin patient appointment summary: admin only, completed visits per
// patient, each date paired with its own findings and remarks from the visit's
// medical record, the same date and service filters as the history.
const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish, localAt } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const ImmunizationDose = require("../../models/ImmunizationDose");
const VaccineSchedule = require("../../models/VaccineSchedule");

const PATH = "/admin/reports/patient-summary";

const seed = async ({ resident, other, parent, doctor }) => {
  const appointments = [];
  const records = [];
  const visit = (fields, record) => {
    const _id = new mongoose.Types.ObjectId();
    const recordId = record ? new mongoose.Types.ObjectId() : null;
    appointments.push({
      _id,
      resident: resident.user._id,
      ageTier: 3,
      prioritySortKey: 3,
      statusHistory: [],
      status: "completed",
      completedBy: doctor.user._id,
      medicalRecord: recordId,
      createdAt: localAt("2026-01-01", "08:00"),
      updatedAt: localAt("2026-01-01", "08:00"),
      ...fields,
    });
    if (record) {
      records.push({
        _id: recordId,
        appointment: _id,
        resident: fields.resident ?? resident.user._id,
        provider: doctor.user._id,
        providerRole: "doctor",
        serviceType: fields.consultationType,
        assessment: "",
        findings: "",
        diagnosis: "",
        recommendations: "",
        notes: "",
        deletedAt: null,
        completedAt: fields.slotStart,
        ...record,
      });
    }
  };

  // Entered out of order: the report lists each patient's dates oldest first.
  visit({ consultationType: "bp_checking", slotStart: localAt("2026-01-23", "09:00") }, { assessment: "Seen", findings: "None", recommendations: "Good", notes: "Staff only note" });
  visit({ consultationType: "bp_checking", slotStart: localAt("2026-01-16", "09:00") }, { assessment: "Seen", findings: "High blood pressure", diagnosis: "Hypertension", healthStatus: "for_monitoring", recommendations: "For monitoring" });
  visit({ consultationType: "consultation", slotStart: localAt("2026-02-02", "10:00") });
  visit({ consultationType: "bp_checking", status: "cancelled", completedBy: null, slotStart: localAt("2026-01-30", "09:00") });
  visit({ consultationType: "general_checkup", resident: other.user._id, slotStart: localAt("2026-01-20", "09:00") }, { assessment: "Normal visit" });
  visit(
    { consultationType: "immunization", resident: parent.user._id, childName: "Test Baby", immunizationBabyId: new mongoose.Types.ObjectId(), slotStart: localAt("2026-01-22", "08:00") },
    { assessment: "Archived", deletedAt: localAt("2026-01-25", "08:00") },
  );
  visit({ consultationType: "consultation", resident: parent.user._id, slotStart: localAt("2026-01-22", "09:00") }, { assessment: "Seen", diagnosis: "Cough" });
  // Accounts no longer on file: no name, so they sort last and fill a second page.
  for (let index = 0; index < 24; index += 1) {
    visit({ consultationType: "bp_checking", resident: new mongoose.Types.ObjectId(), slotStart: localAt("2026-03-05", "09:00") });
  }
  // Immunization visits held open because their doses were recorded outside a session.
  const VERSION = "test-schedule-1";
  const held = (name, babyId, fields = {}) =>
    visit({ consultationType: "immunization", resident: parent.user._id, childName: name, immunizationBabyId: babyId, status: "confirmed", completedBy: null, immunizationDoseKeys: ["bcg-1", "hepb-1"], assignedAt: localAt("2026-02-09", "08:00"), slotStart: localAt("2026-02-12", "08:00"), ...fields });
  const given = new mongoose.Types.ObjectId();
  const noDoses = new mongoose.Types.ObjectId();
  const oldDose = new mongoose.Types.ObjectId();
  held("Test Baby Two", given);
  // The same child booked by hand earlier, with no baby link: still one patient.
  visit({ consultationType: "immunization", resident: parent.user._id, childName: "test baby two ", slotStart: localAt("2026-01-29", "08:00") }, { assessment: "Immunization visit documented in the baby checklist." });
  held("Test Baby Three", noDoses);
  held("Test Baby Four", oldDose);
  // Waiting in the queue, and one the parent cancelled.
  held("Test Baby Five", new mongoose.Types.ObjectId(), { status: "pending", slotStart: null, assignedAt: null, createdAt: localAt("2026-02-15", "08:00") });
  held("Test Baby Six", new mongoose.Types.ObjectId(), { status: "cancelled" });
  const dose = (babyId, doseKey, fields = {}) => ({ babyId, doseKey, scheduleVersion: VERSION, state: "administered", administeredOn: "2026-02-12", recordedBy: doctor.user._id, history: [], ...fields });
  await ImmunizationDose.collection.insertMany([
    dose(given, "bcg-1", { immediateReaction: "Mild redness at the site", remarks: "Return at 6 weeks" }),
    dose(given, "hepb-1"),
    // Given before this visit was booked: it belongs to an earlier visit.
    dose(oldDose, "bcg-1", { administeredOn: "2026-01-05" }),
  ]);
  await VaccineSchedule.collection.insertOne({
    version: VERSION, title: "Test schedule", source: "test", effectiveOn: "2026-01-01", dueWindowDays: 7, slots: [],
    vaccines: [
      { key: "bcg", name: "BCG", shortName: "BCG", doses: [{ key: "bcg-1", label: "Dose 1", slot: "birth" }] },
      { key: "hepb", name: "Hepatitis B", shortName: "Hep B", doses: [{ key: "hepb-1", label: "Birth dose", slot: "birth" }] },
    ],
  });
  await Appointment.collection.insertMany(appointments);
  await MedicalRecord.collection.insertMany(records);
};

const run = async ({ request }, check) => {
  const admin = await createUser("admin");
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const bhw = await createUser("bhw");
  const resident = await createUser("resident");
  const other = await createUser("resident");
  const parent = await createUser("resident");
  await seed({ resident, other, parent, doctor });
  const get = (who, query = "") => request(`${PATH}${query}`, { token: who?.token });

  console.log("\nOnly admins read the summary");
  check("signed out is refused (401)", (await get(null)).status === 401);
  for (const [label, who] of [["doctor", doctor], ["midwife", midwife], ["BHW", bhw], ["resident", resident]]) {
    check(`a ${label} cannot read it (403)`, (await get(who)).status === 403);
  }

  console.log("\nCompleted visits per patient");
  const all = await get(admin);
  check("an admin reads it (200)", all.status === 200, `${all.status} ${all.body.message}`);
  const { summary } = all.body;
  check("figures cover every matching patient", summary.patients === 32 && summary.visits === 35, JSON.stringify(summary));
  check("visits with no findings are counted", summary.withoutFindings === 29, JSON.stringify(summary));
  check("25 patients a page", all.body.patients.length === 25 && all.body.totalPages === 2);
  const byName = (page, name) => page.body.patients.find((patient) => patient.name === name);
  const mine = byName(all, resident.user.fullname);
  check("a cancelled visit is not counted", mine?.count === 3 && mine.visits.length === 3, JSON.stringify(mine));
  check("dates run oldest first", mine?.visits.map((item) => item.day).join() === "2026-01-16,2026-01-23,2026-02-02");
  check("each date keeps its own findings", mine?.visits[0].findings?.text === "High blood pressure" && mine.visits[1].findings?.text === "None");
  check("each date keeps its own diagnosis and status", mine?.visits[0].diagnosis === "Hypertension" && mine.visits[0].healthStatus === "for_monitoring" && mine.visits[1].diagnosis === null, JSON.stringify(mine?.visits[0]));
  check("each date keeps its own remarks", mine?.visits[0].remarks === "For monitoring" && mine.visits[1].remarks === "Good");
  check("a visit with no record says so", mine?.visits[2].hasRecord === false && mine.visits[2].findings === null && mine.visits[2].remarks === null);
  const text = JSON.stringify(all.body);
  check("staff-only notes never leave the server", !text.includes("Staff only note"));
  check("no contact details leave the server", !text.includes("@maslogcare.test"));
  check("the assessment stands in for empty findings, named as such", byName(all, other.user.fullname)?.visits[0].findings?.source === "assessment");
  const baby = byName(all, "Test Baby");
  check("the child is its own patient, the parent beside it", baby?.accountHolder === parent.user.fullname && baby.count === 1);
  check("an archived record is not read", baby?.visits[0].hasRecord === false && baby.visits[0].findings === null);
  check("the parent's own visit is a separate patient, its diagnosis in its own field", byName(all, parent.user.fullname)?.visits[0].findings?.source === "assessment" && byName(all, parent.user.fullname)?.visits[0].diagnosis === "Cough");
  const two = byName(all, "Test Baby Two");
  check("a child with and without a baby link is one patient", two?.count === 2 && two.visits.map((item) => item.day).join() === "2026-01-29,2026-02-12", JSON.stringify(two?.visits.map((item) => item.day)));
  const heldVisit = two?.visits[1];
  check("an immunization visit with recorded vaccines is listed while it is still open", heldVisit?.status === "confirmed", JSON.stringify(heldVisit));
  check("its findings are the vaccines given", heldVisit?.findings?.text === "BCG Dose 1, Hep B Birth dose" && heldVisit.findings.source === "vaccines");
  check("a reaction noted on a dose is kept", heldVisit?.reactions?.[0] === "Mild redness at the site");
  check("its remarks are the dose remarks", heldVisit?.remarks === "Return at 6 weeks");
  const three = byName(all, "Test Baby Three")?.visits[0];
  check("an open immunization visit with no vaccines yet is listed with its status", three?.status === "confirmed" && three.findings === null && three.hasRecord === false, JSON.stringify(three));
  const four = byName(all, "Test Baby Four")?.visits[0];
  check("a dose given before the visit was booked is not shown on it", four && four.findings === null, JSON.stringify(four));
  check("a queued immunization request is listed as pending", byName(all, "Test Baby Five")?.visits[0].status === "pending");
  check("a cancelled immunization visit is not listed", !byName(all, "Test Baby Six"));
  check("a completed visit says so", mine?.visits[0].status === "completed");
  check("names run alphabetically, missing names last", all.body.patients[0].name === "Test Baby" && all.body.patients[1].name === "Test Baby Five" && all.body.patients[24].name === null);

  console.log("\nFilters");
  const january = await get(admin, "?from=2026-01-16&to=2026-01-23&category=bp_checking");
  check("dates and service narrow the visits", january.body.summary.patients === 1 && january.body.patients[0]?.count === 2, JSON.stringify(january.body.summary));
  const empty = await get(admin, "?from=2030-01-01");
  check("nothing in range is an empty page, not an error", empty.status === 200 && empty.body.patients.length === 0 && empty.body.summary.patients === 0);
  check("a malformed date is refused (400)", (await get(admin, "?from=26-11-2026")).status === 400);
  check("an unknown service is refused (400)", (await get(admin, "?category=surgery")).status === 400);
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("the suite ran to the end", false, error.stack);
  }
  await finish(harness, tally);
})();
