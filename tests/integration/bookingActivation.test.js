"use strict";

// Each booking month is recorded once, announced once, and caught up after downtime.

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const BookingPeriod = require("../../models/BookingPeriod");
const Notification = require("../../models/Notification");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { activateBookingPeriod } = require("../../services/bookingWindow/activate");

const at = (day) => new Date(`${day}T09:00:00+08:00`);
const notices = () => Notification.countDocuments({ type: "booking_window_open" });

const run = async (_harness, check) => {
  await Promise.all([BookingPeriod.init(), Notification.init()]);
  const first = await createUser("resident");
  await createUser("resident");
  const waiting = await createUser("resident");
  await User.updateOne({ _id: waiting.user._id }, { $set: { status: "pending" } });
  await createUser("doctor");

  const installed = await activateBookingPeriod({ now: at("2026-12-01") });
  check("the first period on a new install is silent", installed.created && installed.notified === 0, JSON.stringify(installed));
  check("nothing was announced", (await notices()) === 0);

  // The server was off on the 13th; two workers start together on the 16th.
  const results = await Promise.all([1, 2].map(() => activateBookingPeriod({ now: at("2026-12-16") })));
  check("January is recorded once, late", results.filter((r) => r.created).length === 1 && results[0].monthKey === "2027-01", JSON.stringify(results));
  check("each approved resident hears once", (await notices()) === 2);
  const notice = await Notification.findOne({ recipient: first.user._id, type: "booking_window_open" }).lean();
  check("the notice names the month", notice?.title === "Next month is open" && notice.body === "January visits are now open.", JSON.stringify(notice));

  const queued = await Notification.findOne({ type: "booking_window_open" }).select("+pushQueued").lean();
  check("and it is waiting for push delivery", queued.pushQueued === false, JSON.stringify(queued));

  const period = await BookingPeriod.findOne({ monthKey: "2027-01" }).lean();
  check("the period keeps its opening day", period.opensOn === "2026-12-13" && !period.silent && Boolean(period.notifiedAt), JSON.stringify(period));

  const again = await activateBookingPeriod({ now: at("2026-12-16") });
  check("a later run does nothing", !again.created && again.notified === 0 && (await notices()) === 2);
  check("audited once", (await SystemLog.countDocuments({ action: "BOOKING_MONTH_OPENED" })) === 1);

  // A run that died after recording the period but before announcing finishes later.
  await BookingPeriod.updateOne({ monthKey: "2027-01" }, { $set: { notifiedAt: null } });
  await Notification.deleteOne({ recipient: first.user._id, type: "booking_window_open" });
  const resumed = await activateBookingPeriod({ now: at("2026-12-17") });
  check("an unfinished announcement is completed", resumed.notified === 1 && (await notices()) === 2, JSON.stringify(resumed));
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
