"use strict";

// Days and visits shared by the doctor follow-up tests. Every person is invented.
const Appointment = require("../../../models/Appointment");
const MissionSchedule = require("../../../models/MissionSchedule");

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dayAt = (key) => new Date(`${key}T00:00:00+08:00`);
const timeOf = (date) => `${pad(new Date(date).getHours())}:${pad(new Date(date).getMinutes())}`;
const monthDay = (key) => new Date(`${key}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

/** Distinct Monday-to-Friday days next month, so "the next day" is also a service day. */
const workdays = () => {
  const now = new Date();
  const days = [];
  for (let day = 3; days.length < 12; day += 1) {
    const date = new Date(now.getFullYear(), now.getMonth() + 1, day);
    // Tuesdays and Thursdays leave a free service day between any two of them.
    if ([2, 4].includes(date.getDay())) days.push(keyOf(date));
  }
  return days;
};

const sundayNextMonth = () => {
  const now = new Date();
  const date = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  date.setDate(1 + ((7 - date.getDay()) % 7));
  return keyOf(date);
};

/** A confirmed visit happening now, ready to be completed. */
const visitToday = (resident, consultationType = "general_checkup") =>
  Appointment.create({
    resident: resident.user._id,
    consultationType,
    status: "confirmed",
    slotStart: new Date(Date.now() - 60 * 1000),
    slotEnd: new Date(Date.now() + 14 * 60 * 1000),
    ageTier: 6,
    prioritySortKey: 6,
  });

const RECORD = { assessment: "Test assessment", healthStatus: "needs_follow_up", serviceDetails: { chiefComplaint: "Test complaint", gestationalAgeWeeks: 12, reasonForConsultation: "Test reason" } };

const complete = (request, visit, who, record = {}) =>
  request(`/appointments/${visit._id}/complete`, { method: "POST", token: who.token, body: { medicalRecord: { ...RECORD, ...record } } });

const missionOn = (doctor, key, { start = "13:00", end = "14:00", categoryKey = "general_checkup", durationMinutes = 20 } = {}) =>
  MissionSchedule.create({
    date: dayAt(key),
    morningStart: start,
    morningEnd: end,
    afternoonStart: end,
    afternoonEnd: end,
    categories: [{ categoryKey, durationMinutes }],
    createdBy: doctor.user._id,
  });

const followUps = (filter = {}) => Appointment.find({ source: "doctor_follow_up", ...filter }).sort({ slotStart: 1 }).lean();

module.exports = { keyOf, dayAt, timeOf, monthDay, workdays, sundayNextMonth, visitToday, complete, missionOn, followUps, RECORD };
