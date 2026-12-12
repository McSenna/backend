"use strict";

const { createChecker, startHarness, createUser, startOfToday, finish, DAY_MS } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const { callNextInLine } = require("../../services/queueCall/lineCall");
const { buildPushContent } = require("../../services/notification/pushContent");

const DOCTOR_RECORD = { medicalRecord: { assessment: "Test assessment", healthStatus: "good", serviceDetails: { chiefComplaint: "Test complaint" } } };
const BP_RECORD = { medicalRecord: { assessment: "Reading within range.", healthStatus: "good", serviceDetails: { systolic: 118, diastolic: 76 } } };

const todayAt = (hour, minute = 0) => new Date(startOfToday().getTime() + (hour * 60 + minute) * 60 * 1000);

/** A booked visit written straight to the database, so its day and time can be chosen freely. */
const visit = (who, slotStart, { type = "general_checkup", status = "confirmed" } = {}) =>
  Appointment.create({
    resident: who.user._id,
    consultationType: type,
    status,
    ageTier: 6,
    prioritySortKey: 6,
    slotStart,
    slotEnd: slotStart ? new Date(slotStart.getTime() + 10 * 60 * 1000) : null,
    statusHistory: [{ status, timestamp: new Date() }],
  });

const run = async ({ request }, check) => {
  const doctor = await createUser("doctor");
  const bhw = await createUser("bhw");
  const adultA = await createUser("resident", "1990-01-15");
  const adultB = await createUser("resident", "1985-05-05");
  const senior = await createUser("resident", "1950-03-03");
  const adultD = await createUser("resident", "1992-07-07");

  const vA = await visit(adultA, todayAt(8));
  const vB = await visit(adultB, todayAt(8, 30));
  const vD = await visit(adultD, todayAt(9));
  const vC = await visit(senior, todayAt(10));

  const checkIn = (id, who) => request(`/appointments/${id}/check-in`, { method: "PATCH", token: who.token });
  const callIn = (id) => request(`/appointments/${id}/processing`, { method: "PATCH", token: doctor.token });
  const complete = (id, who = doctor, body = DOCTOR_RECORD) => request(`/appointments/${id}/complete`, { method: "POST", token: who.token, body });
  const statusOf = async (row) => (await Appointment.findById(row._id).lean()).status;
  const calledNotices = (row) => Notification.countDocuments({ appointment: row._id, type: "appointment_called" });

  console.log("\nOnly the patient checks in");
  check("a doctor cannot check a patient in", (await checkIn(vA._id, doctor)).status === 403);
  check("a resident cannot check in someone else's visit", (await checkIn(vA._id, adultB)).status === 404);

  const notArrived = await callIn(vA._id);
  check("a patient who has not checked in cannot be called", notArrived.status === 409 && notArrived.body.code === "NOT_CHECKED_IN", JSON.stringify(notArrived.body));

  const first = await checkIn(vA._id, adultA);
  check("the resident checks in on the visit day", first.status === 200 && Boolean(first.body.appointment.checkedInAt));
  check("a check-in before the line has started calls nobody", (await statusOf(vA)) === "confirmed");
  const storedAt = (await Appointment.findById(vA._id).lean()).checkedInAt.getTime();
  const again = await checkIn(vA._id, adultA);
  check(
    "a repeated check-in changes nothing",
    again.status === 200 && again.body.message === "You are already checked in." && (await Appointment.findById(vA._id).lean()).checkedInAt.getTime() === storedAt
  );

  const burst = await Promise.all(Array.from({ length: 5 }, () => checkIn(vD._id, adultD)));
  check(
    "five check-ins at once: all answer, exactly one records it",
    burst.every((res) => res.status === 200) && burst.filter((res) => res.body.message === "You are checked in.").length === 1
  );

  console.log("\nCalling in and completing");
  const called = await callIn(vA._id);
  check("the doctor calls in a checked-in patient", called.status === 200 && called.body.appointment.status === "processing");
  check("the called patient gets one notice", (await calledNotices(vA)) === 1);
  const busy = await callIn(vD._id);
  check("nobody else is called while a patient is in the room", busy.status === 409 && busy.body.code === "QUEUE_ROOM_BUSY");

  await checkIn(vC._id, senior);
  check("a check-in while the room is busy waits its turn", (await statusOf(vC)) === "confirmed");

  const doneA = await complete(vA._id);
  check("completing a visit answers with the next patient called", doneA.status === 201 && String(doneA.body.nextCalled?._id) === String(vC._id), JSON.stringify(doneA.body.nextCalled));
  check("priority group first: the senior is called before the earlier adult slot", (await statusOf(vC)) === "processing");
  check("a patient not checked in is skipped, not removed", (await statusOf(vB)) === "confirmed");
  check("the automatically called patient gets one notice", (await calledNotices(vC)) === 1);
  const notice = await Notification.findOne({ appointment: vC._id, type: "appointment_called" }).select("+pushQueued").lean();
  check("the notice is queued for push", notice?.pushQueued === false);
  const push = await buildPushContent(notice);
  check("the push text names no service or person", push.body === "It is your turn. Please go in now.", push.body);

  console.log("\nThe skipped patient rejoins");
  await checkIn(vB._id, adultB);
  const overview = (await request("/appointments/overview", { token: doctor.token })).body;
  const rankOf = (row) => overview.schedule.find((item) => String(item._id) === String(row._id))?.callRank;
  check("after a late check-in, the earlier slot ranks first among equals", rankOf(vB) === 1 && rankOf(vD) === 2, `${rankOf(vB)} ${rankOf(vD)}`);
  check("the schedule carries no birth dates", overview.schedule.every((row) => row.resident?.dateOfBirth === undefined));

  const doneC = await complete(vC._id);
  check("the rejoined patient is called next", String(doneC.body.nextCalled?._id) === String(vB._id));
  const doneB = await complete(vB._id);
  check("then the remaining checked-in patient", String(doneB.body.nextCalled?._id) === String(vD._id));
  const doneD = await complete(vD._id);
  check("with nobody checked in, nobody is called", doneD.status === 201 && doneD.body.nextCalled === null);

  console.log("\nA check-in into a free room");
  const walkUp = await createUser("resident", "1980-02-02");
  const vF = await visit(walkUp, todayAt(13));
  const arrived = await checkIn(vF._id, walkUp);
  check("once the line has started, a check-in into a free room is called at once", arrived.body.appointment.status === "processing");
  await callNextInLine({ role: "doctor" });
  check("running the line again sends no second notice", (await calledNotices(vF)) === 1);

  console.log("\nConcurrent calls");
  const late1 = await createUser("resident", "1991-01-01");
  const late2 = await createUser("resident", "1993-01-01");
  const vG = await visit(late1, todayAt(14));
  const vH = await visit(late2, todayAt(14, 30));
  await checkIn(vG._id, late1);
  await checkIn(vH._id, late2);
  await Promise.all([complete(vF._id), callNextInLine({ role: "doctor" }), callNextInLine({ role: "doctor" }), checkIn(vH._id, late2)]);
  const inRoom = await Appointment.countDocuments({ consultationType: "general_checkup", status: "processing", slotStart: { $gte: startOfToday() } });
  check("a completion racing other calls puts exactly one patient in the room", inRoom === 1, String(inRoom));
  check("and that patient is the next in order", (await statusOf(vG)) === "processing" && (await statusOf(vH)) === "confirmed");

  console.log("\nCheck-in limits");
  const later = await visit(adultA, new Date(startOfToday().getTime() + 2 * DAY_MS + 9 * 3600 * 1000));
  const early = await checkIn(later._id, adultA);
  check("check-in opens on the visit day", early.status === 409 && early.body.code === "CHECK_IN_CLOSED");
  const request_ = await visit(adultA, null, { status: "pending" });
  check("a request with no time cannot be checked in", (await checkIn(request_._id, adultA)).status === 409);

  console.log("\nOther lines");
  const bpFirst = await visit(adultB, todayAt(8), { type: "bp_checking" });
  const bpNext = await visit(adultD, todayAt(8, 20), { type: "bp_checking" });
  await checkIn(bpFirst._id, adultB);
  await checkIn(bpNext._id, adultD);
  await request(`/appointments/${bpFirst._id}/processing`, { method: "PATCH", token: bhw.token });
  const bpDone = await complete(bpFirst._id, bhw, BP_RECORD);
  check("the BHW line calls the next checked-in patient by itself", bpDone.status === 201 && String(bpDone.body.nextCalled?._id) === String(bpNext._id) && (await statusOf(bpNext)) === "processing");
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("suite ran without an unexpected error", false, error?.stack);
  }
  await finish(harness, tally);
})();
