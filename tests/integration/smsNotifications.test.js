"use strict";

// End to end for appointment SMS: notice -> outbox -> worker -> provider -> status,
// plus reminders, follow-ups, failure handling and the System Logs trail. The provider is a
// local stub: no request leaves this process, and every number here is invented.
process.env.SMS_MODE = "live";
process.env.SMS_PROVIDER = "semaphore";
process.env.SMS_API_KEY = "test-key";
process.env.SMS_SENDER_NAME = "MASLOGCARE";
process.env.SMS_API_URL = "https://sms.example.test/api/v4";

const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const MedicalRecord = require("../../models/MedicalRecord");
const SmsMessage = require("../../models/SmsMessage");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { runSmsCycle } = require("../../services/sms/smsWorker");
const { enqueueFromNotifications } = require("../../services/sms/smsOutbox");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const provider = { behavior: "ok", lookupStatus: "Sent", calls: [], nextId: 1000 };
const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
const fakeFetch = async (url, init) => {
  provider.calls.push({ url, method: init.method, form: init.body ? new URLSearchParams(init.body) : null });
  if (provider.behavior === "down") throw new TypeError("fetch failed");
  if (provider.behavior === "credits") return reply(200, { message: "Your current balance is insufficient." });
  if (init.method === "GET") return reply(200, [{ message_id: url.split("/").pop().split("?")[0], status: provider.lookupStatus }]);
  provider.nextId += 1;
  return reply(200, [{ message_id: provider.nextId, status: "Queued" }]);
};
const sends = () => provider.calls.filter((call) => call.method === "POST").length;
const cycle = (now = new Date()) => runSmsCycle({ now, fetchImpl: fakeFetch });

const book = (resident, slotStart, extra = {}) =>
  Appointment.create({ resident, consultationType: "general_consultation", ageTier: 3, prioritySortKey: 3, status: "confirmed", slotStart, assignedAt: new Date(slotStart.getTime() - 72 * HOUR), ...extra });
const notice = (recipient, appointment, type, sms) =>
  Notification.create({ recipient, appointment: appointment._id, type, title: "Test notice", body: "Test body", ...(sms ? { sms } : {}) });
const trail = async (sms) => (await SystemLog.find({ resourceId: String(sms._id) }).sort({ createdAt: 1, _id: 1 }).lean()).map((log) => log.action);

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await SmsMessage.init();
    const { user: resident } = await createUser("resident");
    await User.updateOne({ _id: resident._id }, { $set: { phone: "09171234567" } });
    const { user: noPhone } = await createUser("resident");
    await User.updateOne({ _id: noPhone._id }, { $set: { phone: "" } });
    const { user: staff, token: staffToken } = await createUser("doctor");
    const { token: adminToken } = await createUser("admin");
    const future = new Date(Date.now() + 5 * 24 * HOUR);

    console.log("\nApproval");
    const visit = await book(resident._id, future);
    await notice(resident._id, visit, "appointment_confirmed");
    await notice(staff._id, visit, "appointment_confirmed");
    await cycle();
    const approved = await SmsMessage.find({ type: "appointment_approved" }).lean();
    check("one approval text, none for the staff copy", approved.length === 1, `got ${approved.length}`);
    check("sent through the provider and waiting on its status", approved[0]?.status === "queued" && approved[0].providerMessageId === "1001");
    check("number normalized to +63", approved[0]?.phone === "+639171234567");
    check("provider got 63 form and the sender name", provider.calls[0]?.form.get("number") === "639171234567" && provider.calls[0]?.form.get("sendername") === "MASLOGCARE");
    check("text carries no name", !approved[0]?.message.includes("Test resident"));
    check("in-app notice still written", (await Notification.countDocuments({ appointment: visit._id, recipient: resident._id })) === 1);

    console.log("\nDuplicates");
    await Promise.all([cycle(), cycle()]);
    check("repeated and parallel passes send nothing more", sends() === 1 && (await SmsMessage.countDocuments({ type: "appointment_approved" })) === 1);

    console.log("\nDelivery status");
    await cycle(new Date(Date.now() + 3 * 60 * 1000));
    const polled = await SmsMessage.findById(approved[0]._id).lean();
    check("status lookup moves it to sent", polled.status === "sent", polled.status);

    console.log("\nReschedule and cancellation");
    const earlier = new Date(future.getTime() - 24 * HOUR);
    await notice(resident._id, visit, "appointment_rescheduled", { previousSlotStart: earlier });
    const selfCancel = await book(resident._id, new Date(future.getTime() + 2 * HOUR), { status: "cancelled" });
    await notice(resident._id, selfCancel, "appointment_cancelled", { previousSlotStart: selfCancel.slotStart });
    const staffCancel = await book(resident._id, new Date(future.getTime() + 4 * HOUR), { status: "declined" });
    await notice(resident._id, staffCancel, "appointment_declined", { previousSlotStart: staffCancel.slotStart });
    await cycle();
    const moved = await SmsMessage.findOne({ type: "appointment_rescheduled" }).lean();
    check("reschedule text names the old schedule", /moved from .+ to /.test(moved?.message ?? ""), moved?.message);
    check("resident's own cancellation is texted too", (await SmsMessage.findOne({ appointment: selfCancel._id }).lean())?.type === "appointment_cancelled");
    const cancelled = await SmsMessage.findOne({ appointment: staffCancel._id }).lean();
    check("staff cancellation texted with its old slot", cancelled?.type === "appointment_cancelled" && cancelled.status === "queued" && /has been cancelled/.test(cancelled.message));

    console.log("\nInvalid number");
    const unreachable = await book(noPhone._id, future);
    await notice(noPhone._id, unreachable, "appointment_confirmed");
    const before = sends();
    await cycle();
    const invalid = await SmsMessage.findOne({ appointment: unreachable._id }).lean();
    check("recorded as failed with a clear reason", invalid?.status === "failed" && invalid.errorCode === "invalid_phone" && /valid Philippine mobile/.test(invalid.errorMessage));
    check("provider never called for it", sends() === before);

    console.log("\nProvider down, then back");
    const later = await book(resident._id, new Date(future.getTime() + 6 * HOUR));
    await notice(resident._id, later, "appointment_confirmed");
    provider.behavior = "down";
    await cycle();
    let retried = await SmsMessage.findOne({ appointment: later._id }).lean();
    check("temporary failure waits for a retry", retried.status === "pending" && retried.errorCode === "network_error" && retried.nextAttemptAt > new Date());
    provider.behavior = "ok";
    await cycle(new Date(Date.now() + 10 * 60 * 1000));
    retried = await SmsMessage.findOne({ appointment: later._id }).lean();
    check("sent once the provider is back", retried.status === "queued" && retried.attempts === 2 && retried.errorCode === null);
    // Read before later sections run more cycles: a status check then rightly appends SMS_SENT.
    check("provider outage: retry scheduled, then accepted", JSON.stringify(await trail(retried)) === JSON.stringify(["SMS_QUEUED", "SMS_RETRY_SCHEDULED", "SMS_ACCEPTED"]), JSON.stringify(await trail(retried)));

    console.log("\nRetries run out");
    const flaky = await book(resident._id, new Date(future.getTime() + 8 * HOUR));
    await notice(resident._id, flaky, "appointment_confirmed");
    provider.behavior = "down";
    for (let pass = 0; pass < 6; pass += 1) await cycle(new Date(Date.now() + pass * 2 * HOUR));
    const exhausted = await SmsMessage.findOne({ appointment: flaky._id }).lean();
    check("stops after five attempts", exhausted.status === "failed" && exhausted.attempts === 5, `${exhausted.status} ${exhausted.attempts}`);

    console.log("\nOut of credits");
    const broke = await book(resident._id, new Date(future.getTime() + 10 * HOUR));
    await notice(resident._id, broke, "appointment_confirmed");
    provider.behavior = "credits";
    await cycle();
    const credits = await SmsMessage.findOne({ appointment: broke._id }).lean();
    check("permanent failure is not retried", credits.status === "failed" && credits.errorCode === "insufficient_credits" && credits.attempts === 1);
    provider.behavior = "ok";

    console.log("\nStale and changed events");
    const old = await book(resident._id, new Date(future.getTime() + 12 * HOUR));
    const oldNotice = await notice(resident._id, old, "appointment_confirmed");
    await Notification.collection.updateOne({ _id: oldNotice._id }, { $set: { createdAt: new Date(Date.now() - 2 * HOUR) } });
    const moving = await book(resident._id, new Date(future.getTime() + 14 * HOUR));
    await notice(resident._id, moving, "appointment_confirmed");
    await enqueueFromNotifications(new Date());
    await Appointment.updateOne({ _id: moving._id }, { $set: { status: "cancelled" } });
    await cycle();
    check("a notice older than 30 minutes is not texted", !(await SmsMessage.exists({ appointment: old._id })));
    const stale = await SmsMessage.findOne({ appointment: moving._id }).lean();
    check("an approval cancelled before sending is held back", stale.status === "skipped" && stale.errorCode === "appointment_changed");

    console.log("\nAbandoned send");
    await SmsMessage.updateOne({ _id: stale._id }, { $set: { status: "processing", nextAttemptAt: new Date(Date.now() - 3 * 60 * 1000) } });
    await cycle();
    check("a send that lost its worker is not resent blindly", (await SmsMessage.findById(stale._id).lean()).errorCode === "unknown_outcome");

    console.log("\nReminders");
    // 10:00 AM in Manila, two weeks before the run. Every row the sections above stamped with the real
    // clock is newer than anything a cycle at this time looks at, so these cycles cannot reach them.
    const anchorDay = new Date(Date.now() - 14 * DAY).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
    const tenAm = new Date(`${anchorDay}T10:00:00+08:00`);
    const tomorrowVisit = await book(resident._id, new Date(tenAm.getTime() + 20 * HOUR));
    const justBooked = await book(resident._id, new Date(tenAm.getTime() + 21 * HOUR), { assignedAt: new Date(tenAm.getTime() - HOUR) });
    await cycle(tenAm);
    await cycle(tenAm);
    check("day-before reminder queued and sent once", (await SmsMessage.countDocuments({ type: "appointment_reminder", appointment: tomorrowVisit._id, status: "queued" })) === 1);
    check("no reminder for a visit booked inside the window", !(await SmsMessage.exists({ type: "appointment_reminder", appointment: justBooked._id })));
    const lateNight = await book(resident._id, new Date(tenAm.getTime() + 37 * HOUR));
    await cycle(new Date(tenAm.getTime() + 13.5 * HOUR)); // 11:30 PM in Manila
    check("no reminders overnight", !(await SmsMessage.exists({ type: "appointment_reminder", appointment: lateNight._id })));

    console.log("\nFollow-ups");
    const tomorrow = new Date(tenAm.getTime() + 14 * HOUR); // midnight in Manila
    const nextWeek = new Date(tomorrow.getTime() + 6 * DAY);
    const savedLongAgo = new Date(tenAm.getTime() - 9 * DAY);
    const dueTomorrow = await MedicalRecord.collection.insertOne({ resident: resident._id, followUpRequired: true, followUpDate: tomorrow, deletedAt: null, createdAt: savedLongAgo, updatedAt: savedLongAgo });
    const justSet = await MedicalRecord.collection.insertOne({ resident: resident._id, followUpRequired: true, followUpDate: nextWeek, deletedAt: null, createdAt: tenAm, updatedAt: tenAm });
    await cycle(tenAm);
    check("follow-up reminder the day before", (await SmsMessage.countDocuments({ type: "follow_up_reminder", medicalRecord: dueTomorrow.insertedId })) === 1);
    const setText = await SmsMessage.findOne({ type: "follow_up_scheduled", medicalRecord: justSet.insertedId }).lean();
    const nextWeekLabel = nextWeek.toLocaleDateString("en-US", { timeZone: "Asia/Manila", weekday: "short", month: "short", day: "numeric", year: "numeric" });
    check("new follow-up gets its set-for-you text", (setText?.message ?? "").includes(nextWeekLabel), `${nextWeekLabel}: ${setText?.message}`);

    console.log("\nSystem Logs trail");
    check("approval text: queued, accepted, sent", JSON.stringify(await trail(approved[0])) === JSON.stringify(["SMS_QUEUED", "SMS_ACCEPTED", "SMS_SENT"]), JSON.stringify(await trail(approved[0])));
    check("held-back text logged as skipped, then the sweep's failure", (await trail(stale)).join() === "SMS_QUEUED,SMS_SKIPPED,SMS_FAILED", (await trail(stale)).join());
    const failedLog = await SystemLog.findOne({ resourceId: String(invalid._id), action: "SMS_FAILED" }).lean();
    check("failure is an error entry from the system", failedLog?.success === false && failedLog.severity === "error" && failedLog.role === "system" && failedLog.userId === null);
    check("failure entry says why", failedLog?.metadata?.sms?.errorCode === "invalid_phone" && /valid Philippine mobile/.test(failedLog.metadata.sms.errorMessage));
    const smsLogs = await SystemLog.find({ action: /^SMS_/ }).lean();
    const stored = JSON.stringify(smsLogs);
    check("no full number and no name stored in any entry", !stored.includes("9171234567") && !stored.includes(resident.fullname));
    check("numbers in entries are masked", smsLogs.every((log) => !log.metadata.sms.phone || /^\+63 \d{3} \*\*\* \d{4}$/.test(log.metadata.sms.phone)));

    const forbidden = await harness.request("/system-logs?logType=SMS%20Notifications", { token: staffToken });
    check("staff cannot read the SMS entries", forbidden.status === 403, String(forbidden.status));
    const listed = await harness.request("/system-logs?logType=SMS%20Notifications&limit=100", { token: adminToken });
    check("SMS Notifications type lists only SMS entries", listed.status === 200 && listed.body.logs.length > 0 && listed.body.logs.every((log) => log.action.startsWith("SMS_")), JSON.stringify(listed.body).slice(0, 200));
    const sentEntry = listed.body.logs.find((log) => log.resourceId === String(approved[0]._id) && log.action === "SMS_SENT");
    check("entry carries its details and the recipient's name", sentEntry?.userName === "System" && sentEntry.sms?.recipientName === resident.fullname && sentEntry.sms.status === "sent" && /\*\*\*/.test(sentEntry.sms.phone ?? ""), JSON.stringify(sentEntry));
    const other = await harness.request("/system-logs?limit=100", { token: adminToken });
    check("other entries carry no SMS details", other.body.logs.filter((log) => !log.action.startsWith("SMS_")).every((log) => log.sms === null));
    const byName = await harness.request(`/system-logs?logType=SMS%20Notifications&search=${encodeURIComponent(resident.fullname)}`, { token: adminToken });
    check("searching the resident's name finds their texts", byName.body.total >= 1 && byName.body.logs.every((log) => log.sms?.recipientName === resident.fullname));
    check("the old SMS page API is gone", (await harness.request("/admin/sms/messages", { token: adminToken })).status === 404);

    console.log("\nDry run");
    process.env.SMS_MODE = "dry_run";
    const dry = await book(resident._id, new Date(future.getTime() + 16 * HOUR));
    await notice(resident._id, dry, "appointment_confirmed");
    const beforeDry = sends();
    await cycle();
    const dryRow = await SmsMessage.findOne({ appointment: dry._id }).lean();
    check("dry run records the text as skipped and sends nothing", dryRow?.status === "skipped" && dryRow.errorCode === "sending_off" && sends() === beforeDry);
  } catch (error) {
    check("suite ran without throwing", false, error?.stack);
  }
  await finish(harness, tally);
})();
