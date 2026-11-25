"use strict";
// Marks an immunization visit attended: the visit's medical record, the baby's
// link to it, and the appointment's completed status, in the caller's transaction.
const Baby = require("../../models/Baby");
const MedicalRecord = require("../../models/MedicalRecord");
const { pushStatusHistory } = require("../../models/Appointment");

const recordCompletedVisit = async ({ appointment, babyId, providerId, now = new Date(), note, session }) => {
  const [record] = await MedicalRecord.create(
    [{
      resident: appointment.resident,
      appointment: appointment._id,
      provider: providerId,
      providerRole: "midwife",
      serviceType: "immunization",
      assessment: "Immunization visit documented in the baby checklist.",
      serviceDetails: { ledgerSummary: true },
      completedAt: now,
      appointmentDate: appointment.slotStart,
    }],
    { session },
  );
  await Baby.updateOne({ _id: babyId }, { $push: { completedVisits: { appointmentId: appointment._id, recordId: record._id } } }, { session });
  appointment.status = "completed";
  appointment.completedAt = now;
  appointment.completedBy = providerId;
  appointment.medicalRecord = record._id;
  pushStatusHistory(appointment, "completed", providerId, note);
  await appointment.save({ session });
  return record;
};

module.exports = { recordCompletedVisit };
