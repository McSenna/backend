"use strict";

// One open appointment per resident: pending, confirmed, rescheduled and processing block a
// new booking of any service; completed, cancelled and declined free the resident. A baby's
// vaccine visit held under a parent's account is the child's, so it does not count.
// Every person is invented. Runs on the in-memory replica set, never Atlas.

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish, DAY_MS } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const User = require("../../models/User");

let keyCount = 0;
const newKey = () => `open-key-${Date.now().toString(36)}-${(keyCount += 1)}`;

/** Holds every insert back, so racing requests all read before any of them writes. */
const withSlowInserts = async (work) => {
  const original = Appointment.create;
  Appointment.create = async function delayedCreate(...args) {
    await new Promise((resolve) => setTimeout(resolve, 150));
    return original.apply(this, args);
  };
  try {
    return await work();
  } finally {
    Appointment.create = original;
  }
};

const resident = async () => {
  const person = await createUser("resident");
  await User.updateOne({ _id: person.user._id }, { $set: { preConsultationStatus: "completed" } });
  return person;
};

const run = async ({ request }, check) => {
  await Appointment.init();
  await createUser("bhw");
  await createUser("midwife");
  const alice = await resident();
  const bea = await resident();
  const MON = upcomingDateKey(1, 1);

  const book = (who, body) => request("/appointments", { method: "POST", token: who.token, body });
  // Residents name a service only; the server assigns the date and time.
  const slot = (consultationType) => ({ consultationType, description: "Monthly reading", requestKey: newKey() });
  const queued = slot;
  const mine = async (who) => (await request("/appointments/me", { token: who.token })).body.appointments ?? [];
  // Closing a visit the way the app does: its request key is released, and a declined one frees its time.
  const setStatus = (id, status, extra = {}) =>
    Appointment.updateOne(
      { _id: id },
      {
        $set: { status, ...extra, ...(status === "declined" ? { immunizationSlotKey: null } : {}) },
        ...(["completed", "declined"].includes(status) ? { $unset: { automationActiveKey: "" } } : {}),
      }
    );
  const refused = (response) => response.status === 409 && response.body.code === "DUPLICATE_BOOKING";

  console.log("\nA confirmed appointment blocks every other booking");
  const firstBody = slot("bp_checking");
  const first = await book(alice, firstBody);
  check("the first booking is accepted", first.status === 201, `${first.status} ${first.body.message}`);
  const id = first.body.appointment?._id;
  const sameService = await book(alice, slot("bp_checking"));
  check("the same service on another day is refused", refused(sameService), `${sameService.status} ${sameService.body.message}`);
  check(
    "the refusal names the appointment and says when to book again",
    /BP Checking/.test(sameService.body.message) && /book again once it is completed or cancelled/.test(sameService.body.message),
    sameService.body.message
  );
  check("another slot service is refused", refused(await book(alice, slot("prenatal"))));
  check("a queued doctor request is refused", refused(await book(alice, queued("general_checkup"))));
  const replay = await book(alice, firstBody);
  check("a retry of the first booking still answers with it", replay.status === 200 && String(replay.body.appointment?._id) === String(id), `${replay.status}`);
  check("nothing extra was saved", (await mine(alice)).length === 1);
  check("another resident is not affected", (await book(bea, slot("bp_checking"))).status === 201);

  console.log("\nIt can still be moved");
  const moved = await request(`/appointments/${id}/reschedule`, { method: "PATCH", token: alice.token, body: { requestKey: newKey() } });
  check("the open appointment can be rescheduled", moved.status === 200 && moved.body.appointment?.status === "rescheduled", `${moved.status} ${moved.body.message}`);
  check("a rescheduled appointment blocks", refused(await book(alice, queued("consultation"))));

  console.log("\nA visit in progress, or missed, still blocks");
  await setStatus(id, "processing");
  const during = await book(alice, queued("consultation"));
  check("a visit in progress blocks", refused(during) && /in progress/.test(during.body.message), during.body.message);
  await setStatus(id, "confirmed", { slotStart: new Date(Date.now() - 3 * DAY_MS) });
  const missed = await book(alice, queued("consultation"));
  check("a past visit never completed blocks and says what to do", refused(missed) && /not marked completed/.test(missed.body.message), missed.body.message);

  console.log("\nClosed appointments free the resident and stay in the history");
  await setStatus(id, "completed");
  const afterCompleted = await book(alice, queued("general_checkup"));
  check("after completion a new one is accepted", afterCompleted.status === 201, `${afterCompleted.status} ${afterCompleted.body.message}`);
  const queuedId = afterCompleted.body.appointment?._id;
  const whileWaiting = await book(alice, slot("bp_checking"));
  check("a request waiting in the queue blocks", refused(whileWaiting) && /waiting/.test(whileWaiting.body.message), whileWaiting.body.message);
  const cancel = await request(`/appointments/${queuedId}/cancel`, { method: "PATCH", token: alice.token, body: {} });
  check("it can be cancelled", cancel.status === 200);
  const afterCancel = await book(alice, slot("bp_checking"));
  check("after cancelling a new one is accepted", afterCancel.status === 201, `${afterCancel.status} ${afterCancel.body.message}`);
  await setStatus(afterCancel.body.appointment?._id, "declined");
  const afterDecline = await book(alice, slot("prenatal"));
  check("after a decline a new one is accepted", afterDecline.status === 201, `${afterDecline.status} ${afterDecline.body.message}`);
  check("earlier appointments are all still listed", (await mine(alice)).length === 4);

  console.log("\nA baby's vaccine visit is the child's, not the parent's");
  const parent = await resident();
  await Appointment.create({
    resident: parent.user._id,
    consultationType: "immunization",
    childName: "Test Child",
    status: "confirmed",
    ageTier: 1,
    prioritySortKey: 1,
    slotStart: localAt(MON, "08:00"),
    slotEnd: localAt(MON, "08:10"),
  });
  const beside = await book(parent, slot("bp_checking"));
  check("the parent can still book for themself", beside.status === 201, `${beside.status} ${beside.body.message}`);

  console.log("\nBookings sent at once from several devices");
  const cara = await resident();
  const dee = await resident();
  const eve = await resident();
  const race = async (who, bodies, label) => {
    const responses = await withSlowInserts(() => Promise.all(bodies.map((body) => book(who, body))));
    const statuses = responses.map((response) => response.status).sort().join();
    const saved = await Appointment.countDocuments({ resident: who.user._id });
    check(label, saved === 1 && statuses === "201,409,409", `${saved} saved, ${statuses}`);
  };
  await race(cara, [slot("bp_checking"), slot("bp_checking"), slot("bp_checking")], "three taps on one service make one");
  await race(dee, [queued("general_checkup"), queued("consultation"), slot("bp_checking")], "a booked service racing two queued requests makes one");
  await race(eve, [slot("prenatal"), slot("bp_checking"), slot("prenatal")], "two services racing make one");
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
