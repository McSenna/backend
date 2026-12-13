"use strict";

// Any month, day by day, for one service line. No reasons, notes or birth dates.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const h = require("./helpers/followUpHarness");
const Appointment = require("../../models/Appointment");
const { clock } = require("../../services/bookingWindow/window");

const run = async ({ request }, check) => {
  const today = new Date();
  clock.now = () => new Date(today.getFullYear(), today.getMonth(), 12, 9);
  const doctor = await createUser("doctor");
  const midwife = await createUser("midwife");
  const resident = await createUser("resident", "1988-04-09");
  const [d1, d2, d3] = h.workdays();
  const nextMonth = d1.slice(0, 7);
  const at = (day, time) => new Date(`${day}T${time}:00+08:00`);
  const book = (day, time, extra = {}) =>
    Appointment.create({
      resident: resident.user._id, consultationType: "general_checkup", status: "confirmed", slotStart: at(day, time), slotEnd: new Date(at(day, time).getTime() + 20 * 60 * 1000),
      ageTier: 6, prioritySortKey: 6, description: "Secret reason", additionalNotes: "Secret note", ...extra,
    });

  await book(d1, "09:00", { source: "doctor_follow_up" });
  await book(d1, "08:00");
  await book(d1, "10:00", { source: "walk_in", callPriority: "emergency", callPriorityDay: d1 });
  await book(d1, "11:00", { status: "cancelled" });
  await book(d1, "11:30", { status: "declined" });
  await book(d1, "13:00", { consultationType: "prenatal", source: "auto_prenatal" });
  await Appointment.create({ resident: resident.user._id, consultationType: "general_checkup", status: "pending", ageTier: 6, prioritySortKey: 6 });
  const full = await h.missionOn(doctor, d2, { start: "13:00", end: "13:20" });
  await book(d2, "13:00", { missionSchedule: full._id, childName: "Test Child" });
  await h.missionOn(doctor, d3);

  const schedule = (month, who = doctor) => request(`/appointments/schedule?month=${month}`, { token: who.token });
  const response = await schedule(nextMonth);
  const days = Object.fromEntries((response.body.days ?? []).map((day) => [day.date, day]));

  check("next month is readable before it opens", response.status === 200 && response.body.month === nextMonth && response.body.openThrough < d1, JSON.stringify([response.status, response.body.openThrough]));
  check("a day lists its visits in time order", days[d1]?.total === 3 && days[d1].items.map((item) => h.timeOf(item.slotStart)).join() === "08:00,09:00,10:00", JSON.stringify(days[d1]));
  check("tagged by how they came", JSON.stringify(days[d1]?.items.map((item) => item.tags)) === JSON.stringify([["request"], ["follow_up"], ["walk_in", "emergency"]]));
  check("with queue number and name", days[d1]?.items[0].queueNumber >= 1 && days[d1].items[0].name === resident.user.fullname);
  check("a full mission day reads full", days[d2]?.mission === "full" && days[d2].items[0].name === "Test Child");
  check("an empty mission day reads open", days[d3]?.mission === "open" && days[d3].total === 0);
  check("no reason, notes or birth date leave the server", !/Secret|dateOfBirth|1988-04-09/.test(JSON.stringify(response.body)));

  const forMidwife = (await schedule(nextMonth, midwife)).body.days ?? [];
  check("a midwife sees only their line", forMidwife.length === 1 && forMidwife[0].items.length === 1 && forMidwife[0].items[0].tags.join() === "follow_up" && forMidwife[0].mission === null, JSON.stringify(forMidwife));

  const thisMonth = h.keyOf(today).slice(0, 7);
  check("this month is readable", (await schedule(thisMonth)).status === 200);
  const later = h.keyOf(new Date(today.getFullYear(), today.getMonth() + 2, 1)).slice(0, 7);
  check("a month further out is readable", (await schedule(later)).status === 200);

  const past = h.keyOf(new Date(today.getFullYear(), today.getMonth() - 2, 10));
  await book(past, "09:00", { status: "completed" });
  const before = await schedule(past.slice(0, 7));
  const day = (before.body.days ?? []).find((row) => row.date === past);
  check("a past month is readable with its completed visit", before.status === 200 && day?.total === 1 && day.items[0].status === "completed" && day.mission === null, JSON.stringify([before.status, before.body.days]));

  for (const month of ["2027-13", "2027-1", "0000-00", ""]) {
    check(`a bad month is refused: "${month}"`, (await schedule(month)).status === 400);
  }
  check("residents cannot read it", (await schedule(nextMonth, resident)).status === 403);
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
