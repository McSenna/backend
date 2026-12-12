"use strict";

// Prenatal care activity. No record says a resident is pregnant now, so this counts visits and
// bookings for the prenatal service and nothing is concluded from them.
const Appointment = require("../../../models/Appointment");
const MedicalRecord = require("../../../models/MedicalRecord");
const { countPeople } = require("./people");

const SERVICE = "prenatal";
// The same "still coming" statuses the BP follow-up reads (bpFollowUp/patientReadings.js).
const ACTIVE = Object.freeze(["confirmed", "rescheduled", "processing"]);

const loadPrenatalSummary = async ({ since, startOfToday }) => {
  const [records, upcomingAppointments] = await Promise.all([
    MedicalRecord.find({ serviceType: SERVICE, completedAt: { $gte: since } }).select("resident masterResidentId source").lean(),
    Appointment.countDocuments({ consultationType: SERVICE, status: { $in: ACTIVE }, slotStart: { $gte: startOfToday } }),
  ]);
  return { visits: records.length, patients: await countPeople(records), upcomingAppointments };
};

module.exports = { loadPrenatalSummary };
