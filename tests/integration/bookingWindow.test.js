"use strict";

// Resident requests are dated only inside the open window; staff and the
// system's own follow-ups and referrals are not held by it.

const { createChecker, startHarness, createUser, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { bookingWindowOf, clock } = require("../../services/bookingWindow/window");
const { processUpcomingMissionSchedulesPriorityQueue } = require("../../services/triageQueue");

const pad = (n) => String(n).padStart(2, "0");
const keyOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const today = new Date();

/** A weekday near the middle of next month. */
const nextMonthDay = (() => {
  const date = new Date(today.getFullYear(), today.getMonth() + 1, 15);
  if (date.getDay() === 0) date.setDate(16);
  return keyOf(date);
})();

const run = async ({ request }, check) => {
  const beforeOpening = new Date(today.getFullYear(), today.getMonth(), 12, 9);
  const afterOpening = new Date(today.getFullYear(), today.getMonth(), 13, 9);
  clock.now = () => beforeOpening;

  const doctor = await createUser("doctor");
  const resident = await createUser("resident");
  const second = await createUser("resident");
  const referred = await createUser("resident");
  await User.updateMany({ _id: { $in: [resident.user._id, second.user._id] } }, { $set: { preConsultationStatus: "completed" } });

  const mission = await request("/mission-schedule", {
    method: "POST",
    token: doctor.token,
    body: {
      date: nextMonthDay,
      startTime: "08:00",
      endTime: "12:00",
      categories: [{ categoryKey: "general_checkup", durationMinutes: 20 }, { categoryKey: "consultation", durationMinutes: 30 }],
    },
  });
  const missionScheduleId = mission.body.missionSchedule?._id;
  check("a mission next month exists", Boolean(missionScheduleId), JSON.stringify(mission.body));

  const submit = async (who, key) =>
    (await request("/appointments", { method: "POST", token: who.token, body: { consultationType: "general_checkup", description: "Check-up", requestKey: key } })).body.appointment?._id;
  const load = (id) => Appointment.findById(id).lean();

  const id = await submit(resident, "window-request-one");
  check("a request past the window stays pending", (await load(id))?.status === "pending");

  const referral = await Appointment.create({
    resident: referred.user._id, consultationType: "consultation", source: "auto_referral",
    status: "pending", ageTier: 6, prioritySortKey: 6,
  });
  await processUpcomingMissionSchedulesPriorityQueue({});
  check("an exempt referral is placed past the window", (await load(referral._id)).status === "confirmed");
  check("the resident request is still waiting", (await load(id)).status === "pending");

  const assigned = await request(`/appointments/${id}/assign`, {
    method: "PATCH",
    token: doctor.token,
    body: { missionScheduleId, categoryKey: "general_checkup", slotStart: localAt(nextMonthDay, "10:00").toISOString() },
  });
  check("staff can place a request past the window", assigned.status === 200, JSON.stringify(assigned.body));
  const log = await SystemLog.findOne({ action: "APPOINTMENT_APPROVED", resourceId: String(id) }).lean();
  check("the override is marked in the audit log", log?.metadata?.outsideBookingWindow === true, JSON.stringify(log?.metadata));

  const waiting = await submit(second, "window-request-two");
  check("the next request also waits", (await load(waiting)).status === "pending");
  clock.now = () => afterOpening;
  await processUpcomingMissionSchedulesPriorityQueue({});
  check("it is placed once the month opens", (await load(waiting)).status === "confirmed");

  const window = await request("/appointments/booking-window", { token: resident.token });
  check("a resident can read the window", window.status === 200 && window.body.openThrough === bookingWindowOf(afterOpening).openThrough, JSON.stringify(window.body));
  check("staff can read it too", (await request("/appointments/booking-window", { token: doctor.token })).status === 200);
  check("a signed-out caller cannot", (await request("/appointments/booking-window")).status === 401);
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
