"use strict";
// Why a baby's automatic immunization visit was or was not booked, and how missed or
// failed runs recover. From the 2026-11-25 report: a baby due since Nov 11 had no visit
// because the schedule was unverified, and nothing said so. Every person here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { startHarness, createUser } = require("./helpers/appointmentHarness");
const Baby = require("../../models/Baby");
const User = require("../../models/User");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const Dose = require("../../models/ImmunizationDose");
const Notification = require("../../models/Notification");
const BookingLock = require("../../models/BookingLock");
require("../../models/MedicalRecord");
require("../../models/MissionSchedule");
const { runImmunizationAppointmentSync, runAutomaticImmunizationAppointments } = require("../../services/immunization/automaticAppointments");
const { reconcileImmunizationBookings } = require("../../services/immunization/bookingReconcile");
const { ensureInitialSchedule } = require("../../services/immunization/registry");
const { todayManila, addDays } = require("../../services/immunization/calendar");
const { positionsOn } = require("../../services/immunization/appointmentPlan");

const THURSDAY = [4];
const AUTO = "auto_immunization";
const at = (day, time = "23:28") => new Date(`${day}T${time}:00+08:00`);

(async () => {
  const h = await startHarness();
  try {
    await Promise.all([Baby, User, Schedule, Appointment, Dose, Notification, BookingLock].map((model) => model.init()));
    // The seed stays pending_verification until the health center approves it, as on the live database.
    const schedule = await ensureInitialSchedule();
    assert.equal(schedule.activationStatus, "pending_verification");
    const verify = () => Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const unverify = () => Schedule.updateOne({ _id: schedule._id }, { $set: { activationStatus: "pending_verification" } });

    await User.collection.insertOne({_id:new mongoose.Types.ObjectId(),fullname:'Synthetic available midwife',email:'scheduler-midwife@example.test',role:'midwife',status:'active'});
    const midwifeId = new mongoose.Types.ObjectId();
    let count = 0;
    const mother = async () => {
      count += 1;
      const _id = new mongoose.Types.ObjectId();
      await User.collection.insertOne({ _id, email: `outcome.${count}@example.test`, fullname: `Fictional mother ${count}`, role: "resident", verified: true, status: "approved", verificationMethod: "master_list", masterResidentId: `OUTCOME-${count}` });
      return { _id, masterResidentId: `OUTCOME-${count}` };
    };
    const baby = async (dateOfBirth, parent) => {
      const owner = parent ?? (await mother());
      const doc = await Baby.create({ motherMasterResidentId: owner.masterResidentId, name: `Fictional baby ${count}`, dateOfBirth, scheduleVersion: schedule.version, createdBy: midwifeId, requestKey: `outcome-${new mongoose.Types.ObjectId()}` });
      return Object.assign(doc, { owner });
    };
    const give = (b, doseKey, administeredOn) =>
      Dose.create({ babyId: b._id, doseKey, scheduleVersion: schedule.version, state: "administered", workflowStatus: "completed", administeredOn, recordedBy: midwifeId });
    const birthDoses = async (b, on) => {
      await give(b, "bcg-1", on);
      await give(b, "hepb-1", on);
    };
    const outcomeOf = async (b) => {
      const { state, visitOn } = (await Baby.findById(b._id).lean()).autoBooking ?? {};
      return { state, visitOn };
    };
    const open = async (b) =>
      (await Appointment.find({ immunizationBabyId: b._id, source: AUTO, status: { $in: ["confirmed", "rescheduled"] } }).lean()).map((row) => ({
        _id: String(row._id), day: todayManila(row.slotStart), slotStart: row.slotStart.toISOString(), keys: row.immunizationDoseKeys, updatedAt: String(row.updatedAt),
      }));
    const notices = (b) => Notification.countDocuments({ recipient: b.owner._id, type: "appointment_confirmed" });
    const pass = (day, options = {}) => runAutomaticImmunizationAppointments({ now: at(day), immunizationDays: THURSDAY, ...options });

    // 1. The reported case, unverified: nothing is booked, and the baby keeps the reason and the day she would get.
    const reported = await baby("2026-09-30");
    await birthDoses(reported, "2026-10-01");
    const unverifiedOutcome = await runImmunizationAppointmentSync(reported._id, { now: at("2026-11-25"), immunizationDays: THURSDAY });
    assert.equal(unverifiedOutcome.state, "unverified");
    assert.deepEqual(await open(reported), []);
    assert.deepEqual(await outcomeOf(reported), { state: "unverified", visitOn: "2026-11-26" });

    // A mother with no account at all gets her own reason once the schedule is verified.
    const orphan = await baby("2026-09-30", { _id: null, masterResidentId: "OUTCOME-NO-ACCOUNT" });
    await birthDoses(orphan, "2026-10-01");

    // The periodic pass counts every outcome.
    let result = await pass("2026-11-25");
    assert.deepEqual(result.outcomes, { unverified: 2 });
    assert.equal(result.failed, 0);

    // 2. Verified two weeks after her doses fell due (nothing ran meanwhile): the next pass books
    // the overdue doses on the next Thursday, 08:00, with one booking notice.
    await verify();
    result = await pass("2026-11-25");
    assert.deepEqual(result.outcomes, { scheduled: 1, no_account: 1 });
    let rows = await open(reported);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].day, "2026-11-26");
    assert.equal(rows[0].slotStart, at("2026-11-26", "08:00").toISOString());
    assert.deepEqual(rows[0].keys, ["penta-1", "opv-1", "pcv-1"]);
    assert.deepEqual(await outcomeOf(reported), { state: "scheduled", visitOn: "2026-11-26" });
    assert.deepEqual(await outcomeOf(orphan), { state: "no_account", visitOn: "2026-11-26" });
    assert.equal(await notices(reported), 1);

    // Repeated and overlapping runs (job, instant sync, a save) leave one visit and one notice, untouched.
    await Promise.all([
      pass("2026-11-25"),
      runImmunizationAppointmentSync(reported._id, { now: at("2026-11-25"), immunizationDays: THURSDAY }),
      runImmunizationAppointmentSync(reported._id, { now: at("2026-11-25"), immunizationDays: THURSDAY }),
    ]);
    assert.deepEqual(await open(reported), rows, "a repeat run writes nothing to the visit");
    assert.equal(await notices(reported), 1);

    // 3. No free position: a full Thursday moves her a week on; every Thursday in the booking
    // window full records "full" and books nothing.
    const fillDay = (day) =>
      Appointment.collection.insertMany(positionsOn(day).map((start) => ({
        resident: new mongoose.Types.ObjectId(), consultationType: "immunization", status: "confirmed", ageTier: 1, prioritySortKey: 1,
        slotStart: start, slotEnd: new Date(start.getTime() + 600000), statusHistory: [],
      })));
    const crowded = await baby("2026-10-22");
    await birthDoses(crowded, "2026-10-22");
    await fillDay("2026-12-03");
    assert.equal((await runImmunizationAppointmentSync(crowded._id, { now: at("2026-11-25"), immunizationDays: THURSDAY })).state, "scheduled");
    assert.equal((await open(crowded))[0].day, "2026-12-10", "a full Thursday rolls to the next one");
    const packed = await baby("2026-10-22");
    await birthDoses(packed, "2026-10-22");
    for (let day = "2026-12-10"; day <= "2027-01-28"; day = addDays(day, 7)) await fillDay(day);
    assert.equal((await runImmunizationAppointmentSync(packed._id, { now: at("2026-11-25"), immunizationDays: THURSDAY })).state, "full");
    assert.deepEqual(await outcomeOf(packed), { state: "full", visitOn: "2026-12-03" });
    assert.deepEqual(await open(packed), []);

    // 4. A run that throws (an inconsistent imported date) is recorded as failed, the pass carries
    // on with the other babies, and the next pass after the record is fixed books her.
    const broken = await baby("2026-09-30");
    await birthDoses(broken, "2026-10-01");
    await Dose.collection.insertOne({ babyId: broken._id, doseKey: "penta-1", scheduleVersion: schedule.version, state: "administered", workflowStatus: "completed", administeredOn: "2026-13-45", recordedBy: midwifeId });
    result = await pass("2026-11-25");
    assert.equal(result.failed, 1);
    assert.equal(result.outcomes.scheduled, 2, "the other babies are still checked");
    assert.equal((await Baby.findById(broken._id).lean()).autoBooking.state, "failed");
    await Dose.updateOne({ babyId: broken._id, doseKey: "penta-1" }, { $set: { administeredOn: "2026-11-12" } });
    result = await pass("2026-11-25");
    assert.equal(result.failed, 0);
    assert.equal((await outcomeOf(broken)).state, "scheduled");

    // 5. The booking notice is written in the booking's transaction: if it fails, no visit is
    // left behind, and the next run books once with one notice.
    const noticeless = await baby("2026-09-30");
    await birthDoses(noticeless, "2026-10-01");
    const writeNotice = Notification.updateOne;
    let failNotice = true;
    Notification.updateOne = function (...args) {
      if (failNotice) {
        failNotice = false;
        throw new Error("notice store unavailable");
      }
      return writeNotice.apply(this, args);
    };
    try {
      await assert.rejects(runImmunizationAppointmentSync(noticeless._id, { now: at("2026-11-25"), immunizationDays: THURSDAY }));
    } finally {
      Notification.updateOne = writeNotice;
    }
    assert.deepEqual(await open(noticeless), []);
    assert.equal((await Baby.findById(noticeless._id).lean()).autoBooking.state, "failed");
    await pass("2026-11-25");
    assert.equal((await open(noticeless)).length, 1);
    assert.equal(await notices(noticeless), 1);

    // 6. A parent's cancellation is kept as the reason until a clinical record changes.
    const cancelled = await Appointment.findOne({ immunizationBabyId: reported._id, source: AUTO, status: "confirmed" });
    cancelled.set({ status: "cancelled", immunizationCancellationOrigin: "resident", slotStart: null, slotEnd: null, immunizationSlotKey: null });
    await cancelled.save();
    await pass("2026-11-25");
    assert.deepEqual(await outcomeOf(reported), { state: "parent_cancelled", visitOn: "2026-11-26" });

    // 7. Reconciliation: a dry run changes nothing, even when it previews verification.
    await unverify();
    const fresh = await baby("2026-09-30");
    await birthDoses(fresh, "2026-10-01");
    await runImmunizationAppointmentSync(fresh._id, { now: at("2026-11-25"), immunizationDays: THURSDAY });
    const snapshot = async () => ({
      appointments: JSON.stringify(await Appointment.find({}).sort({ _id: 1 }).lean()),
      notifications: await Notification.countDocuments(),
      babies: JSON.stringify(await Baby.find({}).sort({ _id: 1 }).lean()),
      schedule: (await Schedule.findById(schedule._id).lean()).activationStatus,
    });
    const before = await snapshot();
    let report = await reconcileImmunizationBookings({ now: at("2026-11-25"), immunizationDays: THURSDAY, babyIds: [fresh._id] });
    assert.equal(report.mode, "dry-run");
    assert.deepEqual(report.outcomes, { unverified: 1 });
    report = await reconcileImmunizationBookings({ now: at("2026-11-25"), immunizationDays: THURSDAY, babyIds: [fresh._id], assumeVerified: true });
    assert.deepEqual(report.changes, { book: 1 });
    assert.deepEqual(report.babies, [{ babyId: String(fresh._id), state: "scheduled", visitOn: "2026-11-26", change: "book" }]);
    assert.deepEqual(await snapshot(), before, "a dry run writes no appointment, notice, baby or schedule");
    await assert.rejects(reconcileImmunizationBookings({ apply: true, assumeVerified: true }), /assume-verified/);

    // Applied once verified: booked; applied again: nothing left to change, no duplicates anywhere.
    await verify();
    report = await reconcileImmunizationBookings({ apply: true, now: at("2026-11-25"), immunizationDays: THURSDAY });
    assert.equal(report.changes.book, 1);
    assert.equal(report.duplicates, 0);
    report = await reconcileImmunizationBookings({ apply: true, now: at("2026-11-25"), immunizationDays: THURSDAY });
    assert.equal(report.changes.book ?? 0, 0);
    assert.equal(report.duplicates, 0);

    // 8. What staff see. The midwife queue overview counts babies left unbooked, by reason; the
    // doctor's does not. Its service breakdown counts today's and upcoming bookings only.
    await Appointment.deleteMany({});
    const { user: resident } = await createUser("resident");
    const now = new Date();
    const row = (offsetDays, status) => {
      const start = new Date(now.getTime() + offsetDays * 86400000);
      return { resident: resident._id, consultationType: "immunization", status, ageTier: 1, prioritySortKey: 1, slotStart: status === "cancelled" ? null : start, slotEnd: status === "cancelled" ? null : new Date(start.getTime() + 600000), statusHistory: [] };
    };
    await Appointment.collection.insertMany([row(7, "confirmed"), row(-7, "confirmed"), row(0, "cancelled"), row(-30, "completed")]);
    const { token: midwifeToken } = await createUser("midwife");
    const { token: doctorToken } = await createUser("doctor");
    const overview = (await h.request("/appointments/overview", { token: midwifeToken })).body;
    assert.equal(overview.breakdown.find((entry) => entry.key === "immunization").count, 1, "only the upcoming visit");
    const babies = await Baby.find({}).lean();
    const expected = Object.entries(Object.groupBy(
      babies.filter(({ autoBooking: o }) => o && (o.state === "failed" || (["no_account", "parent_cancelled", "full", "unverified"].includes(o.state) && o.visitOn))),
      (entry) => entry.autoBooking.state,
    )).map(([state, list]) => ({ _id: state, n: list.length }));
    assert.deepEqual(overview.immunizationBooking.notBooked, Object.fromEntries(expected.map((entry) => [entry._id, entry.n])));
    assert.ok(overview.immunizationBooking.notBooked.no_account >= 1);
    assert.equal(overview.immunizationBooking.scheduleVerified, true);
    const doctorOverview = (await h.request("/appointments/overview", { token: doctorToken })).body;
    assert.equal(doctorOverview.immunizationBooking, null);

    // 9. The queue page's Upcoming tab: booked visits after today, soonest first, matching the
    // overview's upcoming count. Pending requests and past or cancelled rows stay out.
    await Appointment.collection.insertMany([row(14, "rescheduled"), row(3, "pending")]);
    const upcoming = (await h.request("/appointments?view=upcoming", { token: midwifeToken })).body.appointments;
    assert.deepEqual(upcoming.map((visit) => visit.status), ["confirmed", "rescheduled"], "soonest first, booked only");
    const recounted = (await h.request("/appointments/overview", { token: midwifeToken })).body;
    assert.equal(recounted.stats.upcoming, upcoming.length, "the tab count matches its rows");
    const doctorUpcoming = (await h.request("/appointments?view=upcoming", { token: doctorToken })).body.appointments;
    assert.equal(doctorUpcoming.length, 0, "the doctor's scope has no immunization visits");

    console.log("Immunization booking outcomes, recovery and reconciliation passed");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await h.stop();
  }
})();
