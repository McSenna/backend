"use strict";

// The intake summary (a visit's reason and notes) for doctor services:
// lists sent to doctors never carry the text, only the doctor on duty (or any
// doctor when nobody is named) reads it, and every read is logged.
// Every person and every word of intake here is invented.

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const MissionSchedule = require("../../models/MissionSchedule");
const SystemLog = require("../../models/SystemLog");
const { setRealtimeServer } = require("../../realtime/broadcast");
const appointmentPublisher = require("../../realtime/publishers/appointments");

const REASON = "SYNTHETIC-REASON-TEXT";
const NOTES = "SYNTHETIC-NOTES-TEXT";
const GENERAL = { categoryKey: "general_checkup", durationMinutes: 20 };

const makeMission = (dateKey, providers, createdBy) =>
  MissionSchedule.create({
    date: localAt(dateKey, "08:00"),
    morningStart: "08:00",
    morningEnd: "10:00",
    categories: [GENERAL],
    providers,
    createdBy,
  });

const makeVisit = (resident, fields) =>
  Appointment.create({
    resident: resident.user._id,
    consultationType: "general_checkup",
    description: `${REASON} ${fields.tag}`,
    additionalNotes: `${NOTES} ${fields.tag}`,
    ageTier: 4,
    prioritySortKey: 4,
    ...fields.extra,
  });

const booked = (mission, dateKey) => ({
  status: "confirmed",
  missionSchedule: mission._id,
  assignedCategoryKey: "general_checkup",
  slotStart: localAt(dateKey, "08:00"),
  slotEnd: localAt(dateKey, "08:20"),
});

const listChecks = async ({ request }, check, people, visits) => {
  console.log("\nLists sent to doctors carry no intake text");
  const { onDuty, otherDoctor, admin } = people;
  const paths = ["/appointments/pending", "/appointments?status=confirmed", "/appointments?view=upcoming"];
  for (const doctor of [onDuty, otherDoctor]) {
    for (const path of paths) {
      const listed = await request(path, { token: doctor.token });
      const text = JSON.stringify(listed.body);
      check(`${path} for a doctor has no reason or notes`, listed.status === 200 && !text.includes(REASON) && !text.includes(NOTES), text.slice(0, 200));
    }
  }
  const confirmed = await request("/appointments?status=confirmed", { token: otherDoctor.token });
  const row = confirmed.body.appointments.find((item) => item._id === String(visits.named._id));
  check("a doctor's row says there is an intake to read", row?.hasIntake === true);
  check("a doctor's row names the doctors on duty by id", row?.missionSchedule?.providers?.map(String).join() === String(onDuty.user._id));
  const adminList = await request("/appointments?status=confirmed", { token: admin.token });
  check("the admin list still carries the reason", JSON.stringify(adminList.body).includes(REASON));
};

const readChecks = async ({ request }, check, people, visits) => {
  console.log("\nOnly the doctor on duty reads a named mission's intake");
  const { onDuty, otherDoctor, admin, resident, midwife } = people;
  const read = (visit, who) => request(`/appointments/${visit._id}/intake`, { token: who.token });

  const own = await read(visits.named, onDuty);
  check("the doctor on duty reads the reason and notes", own.status === 200 && own.body.intake?.reason.includes(REASON) && own.body.intake?.notes.includes(NOTES), JSON.stringify(own.body));
  check("another doctor is refused on a named mission", (await read(visits.named, otherDoctor)).status === 403);
  check("any doctor reads when no doctor is named", (await read(visits.unnamed, otherDoctor)).status === 200);
  check("any doctor reads a request not yet on a mission", (await read(visits.pending, otherDoctor)).status === 200);
  check("the admin reads it", (await read(visits.named, admin)).status === 200);
  check("a midwife cannot read it", (await read(visits.named, midwife)).status === 403);
  check("a resident cannot read it here", (await read(visits.named, resident)).status === 403);
  check("no sign-in is refused", (await request(`/appointments/${visits.named._id}/intake`)).status === 401);
  check("a midwife service has no intake summary", (await read(visits.prenatal, admin)).status === 404);
  check("a bad id is refused", (await request("/appointments/not-an-id/intake", { token: admin.token })).status === 400);

  const logs = await SystemLog.find({ action: "RECORD_VIEWED", resource: "Appointment" }).lean();
  check("each read is logged: 4 successful reads, 4 entries", logs.length === 4, String(logs.length));
  check("a log names the reader and the visit", logs.some((log) => String(log.userId) === String(onDuty.user._id) && log.resourceId === String(visits.named._id)));
  check("no log holds the intake text", !JSON.stringify(logs).includes(REASON) && !JSON.stringify(logs).includes(NOTES));
};

const actionChecks = async ({ request }, check, people, visits) => {
  console.log("\nAction replies sent to doctors carry no intake text");
  const { otherDoctor } = people;
  // Only a patient checked in on the visit day can be called in, so the visit is moved to now first.
  await Appointment.updateOne({ _id: visits.unnamed._id }, { $set: { slotStart: new Date(), checkedInAt: new Date() } });
  const serving = await request(`/appointments/${visits.unnamed._id}/processing`, { method: "PATCH", token: otherDoctor.token });
  check("starting a visit replies without the text", serving.status === 200 && !JSON.stringify(serving.body).includes(REASON), JSON.stringify(serving.body).slice(0, 200));
  const declined = await request(`/appointments/${visits.pending._id}/reject`, { method: "PATCH", token: otherDoctor.token, body: { reason: "Synthetic decline" } });
  check("declining replies without the text", declined.status === 200 && !JSON.stringify(declined.body).includes(REASON), JSON.stringify(declined.body).slice(0, 200));
};

const realtimeChecks = async (check, visits) => {
  console.log("\nRealtime: the doctor room gets the row without the text");
  const emitted = [];
  const fakeIo = {
    to: (rooms) => ({ except: () => ({ emit: (name, body) => emitted.push({ rooms, name, body }) }) }),
    sockets: { sockets: new Map() },
  };
  setRealtimeServer(fakeIo);
  await appointmentPublisher.publish([{ id: String(visits.named._id), action: "updated", updatedKeys: ["status"] }]);
  setRealtimeServer(null);
  const toDoctors = emitted.filter((event) => event.rooms.includes("role:doctor"));
  const toAdmins = emitted.filter((event) => event.rooms.includes("role:admin"));
  check("doctors get the row", toDoctors.length === 1 && toDoctors[0].body.hasIntake === true);
  check("the doctors' copy has no reason or notes", toDoctors.every((event) => !JSON.stringify(event.body).includes(REASON) && !JSON.stringify(event.body).includes(NOTES)));
  check("admins get the full row, and not in the doctors' emit", toAdmins.length === 1 && JSON.stringify(toAdmins[0].body).includes(REASON) && !toAdmins[0].rooms.includes("role:doctor"));
};

const run = async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    const people = {
      admin: await createUser("admin"),
      onDuty: await createUser("doctor"),
      otherDoctor: await createUser("doctor"),
      midwife: await createUser("midwife"),
      resident: await createUser("resident", "1990-05-05"),
    };
    const day = upcomingDateKey(2, 1);
    const named = await makeMission(day, [people.onDuty.user._id], people.admin.user._id);
    const unnamed = await makeMission(upcomingDateKey(3, 1), [], people.admin.user._id);
    const visits = {
      named: await makeVisit(people.resident, { tag: "named", extra: booked(named, day) }),
      unnamed: await makeVisit(people.resident, { tag: "unnamed", extra: booked(unnamed, upcomingDateKey(3, 1)) }),
      pending: await makeVisit(people.resident, { tag: "pending", extra: { status: "pending" } }),
      prenatal: await makeVisit(people.resident, { tag: "prenatal", extra: { consultationType: "prenatal", status: "pending" } }),
    };
    await listChecks(harness, check, people, visits);
    await readChecks(harness, check, people, visits);
    await realtimeChecks(check, visits);
    await actionChecks(harness, check, people, visits);
  } catch (error) {
    check("the run finished without a crash", false, error.stack);
  }
  await finish(harness, tally);
};

run();
