"use strict";

// SMS reminders: immunization visits by the schedule's reminder days (7, 1, 0 by default, the
// same as in-app), other visits the day before, the sending window, opt-outs and duplicates.
// Every cycle runs at a fixed Manila time two weeks before the run.
const { configureSmsEnv, createSmsProvider, pastAnchor, HOUR, DAY } = require("./helpers/smsHarness");

configureSmsEnv();

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const SmsMessage = require("../../models/SmsMessage");
const User = require("../../models/User");
const VaccineSchedule = require("../../models/VaccineSchedule");
const { runSmsCycle } = require("../../services/sms/smsWorker");
const { addDays } = require("../../services/sms/smsReminderStages");

const provider = createSmsProvider();
const cycle = (now) => runSmsCycle({ now, fetchImpl: provider.fetch });
const remindersFor = (appointment) => SmsMessage.find({ type: "appointment_reminder", appointment: appointment._id }).lean();
const stagesOf = async (appointment) => (await remindersFor(appointment)).map((sms) => sms.dedupeKey.split(":")[1]).sort();

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await SmsMessage.init();
    const anchor = pastAnchor();
    const { day } = anchor;
    const at = (dayOffset, hour, minute = 0) => new Date(`${addDays(day, dayOffset)}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+08:00`);
    const longAgo = at(-30, 9);
    const visit = (resident, consultationType, slotStart, assignedAt = longAgo) =>
      Appointment.create({ resident, consultationType, ageTier: 3, prioritySortKey: 3, status: "confirmed", slotStart, assignedAt });

    const { user: parent } = await createUser("resident");
    const { user: quietParent } = await createUser("resident");
    const { user: optedOut } = await createUser("resident");
    await User.updateOne({ _id: quietParent._id }, { $set: { immunizationRemindersEnabled: false } });
    await User.updateOne({ _id: optedOut._id }, { $set: { smsNotificationsEnabled: false } });

    console.log("\nImmunization visits: 7, 1 and 0 days before");
    const inAWeek = await visit(parent._id, "immunization", at(7, 9, 10));
    const tomorrow = await visit(parent._id, "immunization", at(1, 8, 0));
    const today = await visit(parent._id, "immunization", at(0, 8, 0));
    const inTwoDays = await visit(parent._id, "immunization", at(2, 8, 20));
    const freshlyAssigned = await visit(parent._id, "immunization", at(7, 8, 30), at(0, 6, 0));
    await cycle(at(0, 7, 0));
    check("day of: reminded at 7 AM for an 8 AM visit", (await stagesOf(today)).join() === "same_day", (await stagesOf(today)).join());
    await cycle(at(0, 10, 0));
    check("a week before: reminded", (await stagesOf(inAWeek)).join() === "day_7", (await stagesOf(inAWeek)).join());
    check("the day before: reminded once, not also by the 24-hour rule", (await stagesOf(tomorrow)).join() === "day_before", (await stagesOf(tomorrow)).join());
    check("two days before: no reminder (not a reminder day)", (await remindersFor(inTwoDays)).length === 0);
    check("assigned within the last day: no reminder (its confirmation just went out)", (await remindersFor(freshlyAssigned)).length === 0);
    check("today's visit is not reminded again once it is under 30 minutes away or past", (await stagesOf(today)).join() === "same_day");
    const weekText = (await remindersFor(inAWeek))[0]?.message ?? "";
    const todayText = (await remindersFor(today))[0]?.message ?? "";
    check("the week-ahead text names the date and time", /appointment on .+ at 9:10 AM at /.test(weekText), weekText);
    check("the day-of text says today", /appointment today, .+ at 8:00 AM/.test(todayText), todayText);
    check("reminders go to the provider", ["queued", "sent"].includes((await remindersFor(inAWeek))[0]?.status), JSON.stringify((await remindersFor(inAWeek)).map((s) => [s.status, s.errorCode])));

    console.log("\nOther visits: the day before");
    const general = await visit(parent._id, "general_consultation", at(1, 9, 0));
    await cycle(at(0, 9, 30));
    check("a general visit is reminded 24 hours ahead", (await stagesOf(general)).join() === "day_before");
    check("and never gets the immunization week reminder", !(await stagesOf(general)).includes("day_7"));

    console.log("\nSwitches");
    const quietImmunization = await visit(quietParent._id, "immunization", at(1, 9, 0));
    const quietGeneral = await visit(quietParent._id, "general_consultation", at(1, 9, 30));
    const silent = await visit(optedOut._id, "general_consultation", at(1, 10, 0));
    const silentImmunization = await visit(optedOut._id, "immunization", at(7, 10, 0));
    await cycle(at(0, 11, 0));
    check("immunization reminders off: no immunization reminder text", (await remindersFor(quietImmunization)).length === 0);
    check("immunization reminders off: other reminders still go out", (await stagesOf(quietGeneral)).join() === "day_before");
    check("texts off: no reminder is even queued", (await remindersFor(silent)).length === 0 && (await remindersFor(silentImmunization)).length === 0);

    console.log("\nSwitched off after queueing");
    const late = await visit(parent._id, "general_consultation", at(1, 13, 0));
    provider.behavior = "down";
    await cycle(at(0, 13, 0));
    check("the reminder waits for a retry", (await remindersFor(late))[0]?.status === "pending");
    await User.updateOne({ _id: parent._id }, { $set: { smsNotificationsEnabled: false } });
    provider.behavior = "ok";
    const before = provider.sends();
    await cycle(at(0, 14, 0));
    const held = (await remindersFor(late))[0];
    check("the queued reminder is held back at send time", held?.status === "skipped" && held.errorCode === "sms_opted_out" && provider.sends() === before);
    await User.updateOne({ _id: parent._id }, { $set: { smsNotificationsEnabled: true } });

    console.log("\nDuplicates and the sending window");
    const counted = await SmsMessage.countDocuments({ type: "appointment_reminder" });
    await Promise.all([cycle(at(0, 15, 0)), cycle(at(0, 15, 0))]);
    await cycle(at(0, 18, 0));
    check("repeated and parallel passes queue nothing new", (await SmsMessage.countDocuments({ type: "appointment_reminder" })) === counted);
    const night = await visit(parent._id, "immunization", at(8, 8, 0));
    await cycle(at(1, 5, 0));
    check("no reminders before 7 AM", (await remindersFor(night)).length === 0);
    await cycle(at(1, 7, 0));
    check("sent once the window opens", (await stagesOf(night)).join() === "day_7");

    console.log("\nAn edited schedule");
    await VaccineSchedule.collection.insertOne({ version: "test-sms", title: "Test schedule", source: "test", effectiveOn: addDays(day, -60), activationStatus: "active", dueWindowDays: 0, reminderDays: [3], slots: [], vaccines: [] });
    const threeDays = await visit(parent._id, "immunization", at(5, 9, 0));
    const sevenDays = await visit(parent._id, "immunization", at(9, 9, 0));
    await cycle(at(2, 10, 0));
    check("the schedule's reminder days are used", (await stagesOf(threeDays)).join() === "day_3", (await stagesOf(threeDays)).join());
    check("days the schedule dropped are not", (await remindersFor(sevenDays)).length === 0);
    check("no reminder ever went out for a visit more than a week ahead", !(await SmsMessage.exists({ type: "appointment_reminder", slotStart: { $gt: new Date(at(2, 10, 0).getTime() + 8 * DAY + HOUR) } })));
  } catch (error) {
    check("suite ran without throwing", false, error?.stack);
  }
  await finish(harness, tally);
})();
