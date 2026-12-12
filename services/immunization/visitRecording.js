"use strict";
// Saves the midwife's "Complete immunization visit" screen in ONE transaction: the doses given
// with batch, site and route, one unit off each chosen batch, the skipped doses and readings on the
// visit record, the completed visit and the next booking. Any failure undoes all of it (kape, 2026-11-26).
const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const { COMPLETABLE_STATUSES } = require("../../models/Appointment");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const User = require("../../models/User");
const VaccineSchedule = require("../../models/VaccineSchedule");
const { IMMUNIZATION_LOCATION } = require("../../config/healthCenter");
const { badRequest, conflict, notFound } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { assertValidObjectId } = require("../../utils/objectId");
const { assertCompletionDayReached } = require("../appointment/serviceDayRules");
const { assertMidwife, motherIdentity, verifiedAccountFilter } = require("./access");
const { targetDate, todayManila } = require("./calendar");
const { audit } = require("./clinicalRecords");
const { assertVisitCompletionOpen } = require("./completionWindow");
const { signedInClinician } = require("./validation");
const { releaseVaccineDose } = require("./vaccineStock");
const { planDoseWrites, readSubmission } = require("./visitSubmission");
const { recordCompletedVisit } = require("./visitRecord");
const { autoCallAfter } = require("../queueCall/autoCall");

const clockManila = (now) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);

const loadVisit = async ({ appointmentId, babyId, session }) => {
  const appointment = await Appointment.findById(appointmentId).session(session);
  if (!appointment) throw notFound("This appointment is unavailable. Refresh the queue.");
  if (appointment.consultationType !== "immunization") throw badRequest("Choose an immunization appointment.");
  // Identity by unique id only: the baby the screen showed must be the one the visit is linked to.
  if (!appointment.immunizationBabyId || String(appointment.immunizationBabyId) !== String(babyId))
    throw conflict("This visit is linked to a different baby record now. Close and reopen the visit.");
  if (appointment.status === "completed") throw conflict("This visit is already completed.", ERROR_CODES.VISIT_ALREADY_COMPLETED);
  if (!COMPLETABLE_STATUSES.includes(appointment.status)) throw conflict("Only a scheduled or processing visit can be completed.");
  assertCompletionDayReached(appointment);
  assertVisitCompletionOpen();
  return appointment;
};

const doseValues = ({ write, release, baby, user, clinician, today, now }) => ({
  administeredOn: today,
  administeredAt: clockManila(now),
  historical: false,
  administeredBy: clinician,
  facility: IMMUNIZATION_LOCATION,
  lotNumber: release.batchNumber,
  route: write.vaccine.route,
  site: write.site,
  recordedBy: user.userId,
  reviewRequired: today !== targetDate(baby.dateOfBirth, write.slot),
});

const saveDose = async ({ write, values, baby, user, session }) => {
  const { current } = write;
  if (!current) {
    const history = [audit(user, "administered", "Recorded at the immunization visit", null)];
    await Dose.create([{ ...values, babyId: baby._id, doseKey: write.doseKey, scheduleVersion: baby.scheduleVersion, state: "administered", workflowStatus: "completed", createdBy: user.userId, updatedBy: user.userId, history }], { session });
    return;
  }
  current.history.push(audit(user, "administered", "Recorded at the immunization visit", current));
  current.set({ ...values, state: "administered", workflowStatus: "completed", updatedBy: user.userId, followUpOn: undefined, reason: undefined, revision: current.revision + 1 });
  await current.save({ session });
};

const itemGiven = ({ release }) => ({
  item: release.item._id, itemName: release.item.name, specification: release.item.specification || "", category: release.item.category,
  unit: release.item.unit, quantity: 1, batchNumbers: [release.batchNumber], expiryDate: release.expiryDate, transactions: [release.movement._id],
});

const recordImmunizationVisit = async (user, body) => {
  assertMidwife(user);
  const appointmentId = assertValidObjectId(body.appointmentId, "appointment");
  const babyId = assertValidObjectId(body.babyId, "baby");
  const submission = readSubmission(body);
  const clinician = await signedInClinician(user);
  const session = await mongoose.startSession();
  let result;
  let visit;
  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const today = todayManila(now);
      const appointment = await loadVisit({ appointmentId, babyId, session });
      const baby = await Baby.findById(babyId).session(session).lean();
      if (!baby) throw notFound("This baby record is unavailable. Close and reopen the visit.");
      const mother = await motherIdentity(user, baby.motherMasterResidentId, session);
      // Every clinical write on a baby bumps this first, so two saves for one baby run one after the other.
      await Baby.updateOne({ _id: baby._id }, { $inc: { revision: 1 } }, { session });
      const schedule = await VaccineSchedule.findOne({ version: baby.scheduleVersion }).session(session).lean();
      if (!schedule) throw conflict("The saved schedule version is unavailable. Contact the administrator.");
      const stored = await Dose.find({ babyId: baby._id }).session(session);
      const { writes, skipped } = planDoseWrites({ baby, schedule, records: new Map(stored.map((row) => [row.doseKey, row])), submission, today });

      const recordId = new mongoose.Types.ObjectId();
      const links = { patientId: appointment.resident, appointmentId: appointment._id, medicalRecordId: recordId };
      const actor = { userId: user.userId, role: user.role };
      const given = [];
      for (const write of writes) {
        const release = await releaseVaccineDose({ batchId: write.batchId, vaccineKey: write.vaccine.key, vaccineName: write.name, today, actor, links, session });
        await saveDose({ write, values: doseValues({ write, release, baby, user, clinician, today, now }), baby, user, session });
        given.push({ write, release });
      }

      const owner = await User.findOneAndUpdate({ _id: appointment.resident, ...verifiedAccountFilter(mother.masterResidentId) }, { $inc: { immunizationReminderFence: 1 } }, { session, returnDocument: "after" }).select("_id").lean();
      if (!owner) await require("./appointmentLinkCorrection").correctAppointmentRecipient(appointment, baby, mother, user, session);
      const visitScreen = { weightKg: submission.weightKg, temperatureC: submission.temperatureC, givenDoseKeys: writes.map((write) => write.doseKey), skippedDoses: skipped };
      await recordCompletedVisit({ appointment, babyId: baby._id, providerId: user.userId, now, note: "Completed from the immunization visit screen", session, details: { recordId, serviceDetails: { visitScreen }, notes: submission.notes, itemsGiven: given.map(itemGiven) } });
      await require("./medicalRecordSummary").syncImmunizationMedicalRecord(baby, schedule, user, session);
      await require("./reminderWorker").cancelPendingForBaby(baby._id, session);
      const nextAppointment = await require("./appointmentSync").syncImmunizationAppointment(baby._id, { session, actorId: user.userId });
      visit = { consultationType: appointment.consultationType, slotStart: appointment.slotStart };
      result = { appointmentId: String(appointment._id), medicalRecordId: String(recordId), recordedDoseKeys: visitScreen.givenDoseKeys, nextAppointment };
    });
  } catch (error) {
    if (error.code === 11000) throw conflict("One of these doses was just recorded by someone else. Reload the visit.");
    throw error;
  } finally {
    await session.endSession();
  }
  // The room is free once the visit is closed, so the next checked-in patient is called.
  await autoCallAfter({ visit, trigger: "completion" });
  return result;
};

module.exports = { recordImmunizationVisit };
