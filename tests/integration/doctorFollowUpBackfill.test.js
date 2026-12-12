"use strict";

// Follow-up dates recorded before this feature become visits, once, on request.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const h = require("./helpers/followUpHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const { backfillDoctorFollowUps } = require("../../services/followUp/backfill");

const run = async (_harness, check) => {
  await Promise.all([Appointment.init(), MedicalRecord.init()]);
  const doctor = await createUser("doctor");
  const [d1, d2] = h.workdays();
  const past = h.keyOf(new Date(Date.now() - 3 * 24 * 60 * 60 * 1000));

  const recordWith = async (followUpDate, extra = {}) => {
    const resident = await createUser("resident");
    const visit = await h.visitToday(resident);
    await Appointment.updateOne({ _id: visit._id }, { $set: { status: "completed", completedAt: new Date() } });
    return MedicalRecord.create({
      resident: resident.user._id, appointment: visit._id, provider: doctor.user._id, providerRole: "doctor",
      serviceType: "general_checkup", assessment: "Test", healthStatus: "needs_follow_up", followUpRequired: true,
      followUpDate: h.dayAt(followUpDate), completedAt: new Date(), ...extra,
    });
  };

  const due = await recordWith(d1);
  await recordWith(past);
  const cancelled = await recordWith(d1);
  await Appointment.create({
    resident: cancelled.resident, consultationType: "general_checkup", source: "doctor_follow_up", status: "cancelled",
    automationEventKey: `follow-up:${cancelled._id}`, ageTier: 6, prioritySortKey: 6,
  });
  // An encoded walk-in record has no visit to follow up from.
  await MedicalRecord.collection.insertOne({
    provider: doctor.user._id, providerRole: "doctor", serviceType: "general_checkup", source: "walk_in",
    followUpRequired: true, followUpDate: h.dayAt(d1), completedAt: new Date(), deletedAt: null,
  });
  await h.missionOn(doctor, d2, { start: "13:00", end: "13:20" });
  await recordWith(d2);
  const blocked = await recordWith(d2);

  const count = () => Appointment.countDocuments({ source: "doctor_follow_up", status: "confirmed" });
  const dry = await backfillDoctorFollowUps();
  check("a dry run counts the future ones", dry.candidates === 3 && dry.created === 0, JSON.stringify(dry));
  check("and writes nothing", (await count()) === 0);

  const applied = await backfillDoctorFollowUps({ apply: true });
  check("apply books what fits", applied.created === 2 && (await count()) === 2, JSON.stringify(applied));
  check("a full day is reported, not forced",
    applied.skipped.length === 1 && applied.skipped[0].recordId === String(blocked._id) && /^That date is full\./.test(applied.skipped[0].reason),
    JSON.stringify(applied.skipped));
  const booked = await Appointment.findOne({ sourceEncounter: due._id }).lean();
  check("on the recorded date", h.keyOf(booked.slotStart) === d1);
  check("the cancelled one is not recreated", (await Appointment.countDocuments({ automationEventKey: `follow-up:${cancelled._id}` })) === 1);

  const again = await backfillDoctorFollowUps({ apply: true });
  check("a second apply books nothing", again.created === 0 && again.candidates === 1 && (await count()) === 2, JSON.stringify(again));
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("run finished", false, error.stack);
  }
  await finish(harness, tally);
})();
