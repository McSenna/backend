"use strict";

// A follow-up keeps its date through mission edits, resident changes and record removal.

const { configureSmsEnv } = require("./helpers/smsHarness");
configureSmsEnv();

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const h = require("./helpers/followUpHarness");
const Appointment = require("../../models/Appointment");
const MedicalRecord = require("../../models/MedicalRecord");
const Notification = require("../../models/Notification");
const SmsMessage = require("../../models/SmsMessage");
const User = require("../../models/User");
const { clock } = require("../../services/bookingWindow/window");
const { planReminders } = require("../../services/sms/smsReminders");
const { deleteMedicalRecord } = require("../../services/medicalRecord/deletionService");
const { processMissionSchedulePriorityQueue } = require("../../services/triageQueue");

const run = async ({ request }, check) => {
  await Promise.all([Appointment.init(), MedicalRecord.init()]);
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const [d1, d2, d3, d4, d5, d6, d7, d8] = h.workdays();

  const newResident = async () => {
    const resident = await createUser("resident");
    await User.updateOne({ _id: resident.user._id }, { $set: { preConsultationStatus: "completed" } });
    return resident;
  };
  /** Completes a visit and returns the follow-up it booked on `day`. */
  const followUpOn = async (day, resident) => {
    const who = resident ?? (await newResident());
    const visit = await h.visitToday(who);
    const response = await h.complete(request, visit, doctor, { followUpDate: day });
    if (response.status !== 201) throw new Error(`completion failed: ${response.body.message}`);
    const record = await MedicalRecord.findOne({ appointment: visit._id }).lean();
    const row = await Appointment.findOne({ source: "doctor_follow_up", sourceEncounter: record._id }).lean();
    return { row, record, resident: who };
  };
  const load = (row) => Appointment.findById(row._id).lean();
  const mission = (date, categoryKey, startTime, endTime, durationMinutes = 20) =>
    request("/mission-schedule", { method: "POST", token: doctor.token, body: { date, startTime, endTime, categories: [{ categoryKey, durationMinutes }] } });
  const submit = async (resident, key) =>
    (await request("/appointments", { method: "POST", token: resident.token, body: { consultationType: "general_checkup", description: "Check-up", requestKey: key } })).body.appointment?._id;
  const rescheduledNotices = (row) => Notification.countDocuments({ appointment: row._id, type: "appointment_rescheduled" });

  console.log("\nA new mission takes in the day's follow-ups");
  const a = await followUpOn(d1);
  const waiting = await newResident();
  const waitingId = await submit(waiting, "follow-up-changes-one");
  const created = await mission(d1, "general_checkup", "08:00", "12:00");
  const missionId = created.body.missionSchedule?._id;
  let row = await load(a.row);
  check("it joins the mission and keeps its time", String(row.missionSchedule) === String(missionId) && h.timeOf(row.slotStart) === "08:00" && row.assignedDurationMinutes === 20, JSON.stringify(row));
  const queued = await Appointment.findById(waitingId).lean();
  check("a queued request takes a different time", queued.status === "confirmed" && h.timeOf(queued.slotStart) === "08:20", JSON.stringify([queued.status, queued.slotStart]));

  const b = await followUpOn(d2);
  const moved = await mission(d2, "general_checkup", "13:00", "17:00");
  row = await load(b.row);
  check("a time outside the mission hours moves inside them", h.timeOf(row.slotStart) === "13:00" && String(row.missionSchedule) === String(moved.body.missionSchedule?._id), JSON.stringify(row));
  check("the patient is told once", (await rescheduledNotices(b.row)) === 1);

  const c = await followUpOn(d3);
  await mission(d3, "consultation", "13:00", "17:00", 30);
  row = await load(c.row);
  check("a mission without the service leaves it in place", row.status === "confirmed" && h.timeOf(row.slotStart) === "08:00" && !row.missionSchedule);
  check("and staff see why", row.schedulingIssue === "The mission on this day does not offer this service. The follow-up keeps its time.", row.schedulingIssue);

  console.log("\nMoving or removing a mission");
  const patched = await request(`/mission-schedule/${missionId}`, { method: "PATCH", token: doctor.token, body: { date: d4, startTime: "08:00", endTime: "12:00", categories: [{ categoryKey: "general_checkup", durationMinutes: 20 }] } });
  row = await load(a.row);
  check("a moved mission leaves the follow-up on its date", patched.status === 200 && row.status === "confirmed" && h.keyOf(row.slotStart) === d1 && !row.missionSchedule, JSON.stringify([patched.body.message, row.status, row.slotStart]));
  await request(`/mission-schedule/${moved.body.missionSchedule._id}`, { method: "DELETE", token: doctor.token });
  row = await load(b.row);
  check("a deleted mission leaves it on its date and time", row.status === "confirmed" && h.timeOf(row.slotStart) === "13:00" && !row.missionSchedule);

  console.log("\nThe resident changes it");
  const today = new Date();
  clock.now = () => new Date(today.getFullYear(), today.getMonth(), 12, 9);
  const replaced = await request(`/appointments/${c.row._id}/reschedule`, { method: "PATCH", token: c.resident.token, body: {} });
  row = await load(c.row);
  check("rescheduling moves it to a later day, never to the queue", replaced.status === 200 && row.status === "rescheduled" && h.keyOf(row.slotStart) > d3, JSON.stringify([replaced.body.message, row.status, row.slotStart]));

  const e = await followUpOn(d5);
  const cancelled = await request(`/appointments/${e.row._id}/cancel`, { method: "PATCH", token: e.resident.token, body: {} });
  await mission(d5, "general_checkup", "08:00", "12:00");
  check("a cancelled follow-up stays cancelled", cancelled.status === 200 && (await load(e.row)).status === "cancelled" && (await Appointment.countDocuments({ sourceEncounter: e.record._id })) === 1);

  console.log("\nOne visit of a service per day");
  const same = await newResident();
  await followUpOn(d6, same);
  check("a resident with an open follow-up cannot send another request", !(await submit(same, "follow-up-changes-two")));
  // An older account can still hold both, so placement has to cope with it.
  const sameId = (await Appointment.create({ resident: same.user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6 }))._id;
  await mission(d6, "general_checkup", "08:00", "12:00");
  const request2 = await Appointment.findById(sameId).lean();
  check("a queued request is not placed on the follow-up's day", !request2.slotStart || h.keyOf(request2.slotStart) !== d6, JSON.stringify([request2.status, request2.slotStart]));

  console.log("\nBefore a follow-up has joined its mission");
  clock.now = () => new Date(today.getFullYear(), today.getMonth(), 13, 9);
  const held = await followUpOn(d8);
  // The moment between a mission being saved and its follow-ups being brought onto it.
  const fresh = await h.missionOn(doctor, d8, { start: "08:00", end: "09:00" });
  const next = await newResident();
  await Appointment.create({ resident: next.user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6 });
  await processMissionSchedulePriorityQueue(fresh._id, {});
  const placed = await Appointment.find({ missionSchedule: fresh._id, _id: { $ne: held.row._id } }).lean();
  check("placement leaves its time alone", placed.length > 0 && placed.every((item) => item.slotStart >= held.row.slotEnd || item.slotEnd <= held.row.slotStart), JSON.stringify(placed.map((item) => item.slotStart)));

  console.log("\nTexts and removal");
  const g = await followUpOn(d7);
  const unheld = await MedicalRecord.create({
    resident: (await newResident()).user._id, provider: midwife.user._id, providerRole: "midwife",
    appointment: (await h.visitToday(await newResident(), "prenatal"))._id,
    serviceType: "prenatal", assessment: "Test", healthStatus: "needs_follow_up", followUpRequired: true,
    followUpDate: h.dayAt(d7), completedAt: new Date(),
  });
  await planReminders(new Date(`${h.keyOf(new Date())}T10:00:00+08:00`));
  check("a record with a booked follow-up sends no record text", (await SmsMessage.countDocuments({ medicalRecord: g.record._id })) === 0);
  check("a record without one still does", (await SmsMessage.countDocuments({ medicalRecord: unheld._id, type: "follow_up_scheduled" })) === 1);

  const record = await MedicalRecord.findById(g.record._id).lean();
  await deleteMedicalRecord({ userId: String(doctor.user._id), role: "doctor" }, { recordId: String(record._id), reason: "Entered in error", expectedUpdatedAt: record.updatedAt.toISOString() });
  row = await load(g.row);
  check("removing the record cancels its follow-up", row.status === "cancelled", row.status);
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
