"use strict";
// A midwife's immunization save books the baby's next visit in the same request,
// returns it for her confirmation, and the mother sees it in her appointments.
// Real clock, configured immunization day. Every person and baby here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const h = require("./helpers/medicalRecordHarness");
const User = require("../../models/User");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const { addDays, todayManila } = require("../../services/immunization/calendar");
const { nextImmunizationDay, configuredImmunizationDays } = require("../../services/immunization/nextVisitPlan");
const { positionsOn } = require("../../services/immunization/appointmentPlan");

const post = (path, user, body) => h.request(`/immunization${path}`, { method: "POST", headers: h.as(user), body });
const labels = (outcome) => outcome.appointment.doses.map((dose) => `${dose.shortName} ${dose.doseNumber}`);

(async () => {
  try {
    await h.setupWithFixtures();
    await require("../../services/immunization/initialize").initializeImmunization();
    await Schedule.updateOne({}, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const midwife = await h.createStaff("midwife");
    const mother = await h.createStaff("resident");
    await User.updateOne({ _id: mother._id }, { $set: { masterResidentId: "TEST-F", verificationMethod: "admin_review" } });

    // About seven weeks old: the 6-week doses are past due, so the visit is today if today is an
    // immunization day with a position still ahead, otherwise the next immunization day.
    const today = todayManila();
    const born = addDays(today, -50);
    const todayOpen = positionsOn(today).some((position) => position > new Date(Date.now() + 60000));
    const expectedDay = nextImmunizationDay(todayOpen ? today : addDays(today, 1), configuredImmunizationDays());
    const baby = (await post("/babies", midwife, { motherMasterResidentId: "TEST-F", dateOfBirth: born, requestKey: "saves-1", name: "Fictional baby" })).body.baby;
    const ctx = { motherMasterResidentId: "TEST-F", babyId: baby._id };

    let saved = await post("/administrations", midwife, { ...ctx, doseKey: "bcg-1", administeredOn: born });
    assert.equal(saved.status, 201, JSON.stringify(saved.body));
    assert.equal(saved.body.nextAppointment.state, "scheduled");
    assert.equal(saved.body.nextAppointment.appointment.date, expectedDay);
    assert.deepEqual(labels(saved.body.nextAppointment), ["Hep B 1", "Penta 1", "OPV 1", "PCV 1"]);

    saved = await post("/administrations", midwife, { ...ctx, doseKey: "hepb-1", administeredOn: born });
    assert.equal(saved.body.nextAppointment.appointment.date, expectedDay, "same visit");
    assert.deepEqual(labels(saved.body.nextAppointment), ["Penta 1", "OPV 1", "PCV 1"], "the confirmation lists what is still due");

    const mine = await h.request("/appointments/me", { headers: h.asResident(mother) });
    const visits = (mine.body.appointments || []).filter((row) => row.consultationType === "immunization");
    assert.equal(visits.length, 1, "the mother sees one visit");
    assert.equal(todayManila(new Date(visits[0].slotStart)), expectedDay);
    assert.equal(visits[0].status, "confirmed");

    // Deleting (voiding) a record puts its dose back on the visit.
    const checklist = await post("/checklist", midwife, ctx);
    const hepb = checklist.body.history.find((row) => row.doseKey === "hepb-1");
    const voided = await post("/corrections", midwife, { ...ctx, doseKey: "hepb-1", action: "void", reason: "Entered on the wrong baby", expectedRevision: hepb.revision });
    assert.equal(voided.status, 200, JSON.stringify(voided.body));
    assert.deepEqual(labels(voided.body.nextAppointment), ["Hep B 1", "Penta 1", "OPV 1", "PCV 1"]);
    assert.equal(await Appointment.countDocuments({ immunizationBabyId: baby._id, source: "auto_immunization", status: "confirmed" }), 1, "never a duplicate");
    assert.equal(checklist.body.nextScheduledDate, expectedDay, "the record shows the booked visit");

    // A save before verification books nothing and says why.
    await Schedule.updateOne({}, { $set: { activationStatus: "pending_verification" } });
    saved = await post("/administrations", midwife, { ...ctx, doseKey: "hepb-1", administeredOn: born });
    assert.equal(saved.body.nextAppointment.state, "unverified");

    console.log("Immunization saves book the next visit");
    await h.teardown();
  } catch (error) {
    console.error(error);
    await h.teardown().catch(() => {});
    process.exit(1);
  }
})();
