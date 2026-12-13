"use strict";

// Appointment SMS from the real endpoints: booking, staff reschedule and cancel, the
// resident's own changes (texted too), a retried cancel, a provider outage during saves,
// and the resident's and admin's text-message switch.
const { configureSmsEnv, createSmsProvider, eventually } = require("./helpers/smsHarness");

configureSmsEnv();

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const SmsMessage = require("../../models/SmsMessage");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { runSmsCycle } = require("../../services/sms/smsWorker");

// Anything that is not the stubbed provider (for example the mailer) must not leave the process.
global.fetch = async (url) => {
  throw new Error(`Unexpected outbound request to ${url}`);
};

const provider = createSmsProvider();
const cycle = (now = new Date()) => runSmsCycle({ now, fetchImpl: provider.fetch });
const iso = (date) => new Date(date).toISOString();
const textsFor = (appointmentId) => SmsMessage.find({ appointment: appointmentId }).sort({ createdAt: 1 }).lean();

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  const { request } = harness;
  try {
    await SmsMessage.init();
    const ana = await createUser("resident");
    const bea = await createUser("resident");
    const admin = await createUser("admin");
    const doctor = await createUser("doctor");
    await createUser('bhw');
    await User.updateMany({role:'resident'},{$set:{preConsultationStatus:'completed'}});
    // An account made before the switch existed has no field at all; it must read as on.
    await User.collection.updateOne({ _id: ana.user._id }, { $unset: { smsNotificationsEnabled: "" } });
    const MON = upcomingDateKey(1, 1);
    const TUE = upcomingDateKey(2, 1);
    const WED = upcomingDateKey(3, 1);

    const bookBp = async (who, dateKey, time, key) => {
      const { status, body } = await request("/appointments", {
        method: "POST",
        token: who.token,
        body: { consultationType: "bp_checking", description: "Monthly reading", requestKey: key },
      });
      const id = body.appointment?._id;
      await eventually(() => Notification.exists({ appointment: id, recipient: who.user._id, type: "appointment_confirmed" }));
      return { status, id,slotStart:body.appointment?.slotStart };
    };
    const reschedule = (id, who, dateKey, time) =>
      request(`/appointments/${id}/reschedule`, { method: "PATCH", token: who.token, body: who.user.role==="resident"?{requestKey:`sms-auto-replace-${id}`}:{ appointmentDate: dateKey, slotStart: iso(localAt(dateKey, time)) } });
    const cancel = (id, who) => request(`/appointments/${id}/cancel`, { method: "PATCH", token: who.token, body: { reason: "Schedule conflict" } });

    console.log("\nBooking");
    const anaVisit = await bookBp(ana, MON, "09:00", "sms-trigger-ana");
    check("the booking succeeds", anaVisit.status === 201 || anaVisit.status === 200, String(anaVisit.status));
    await cycle();
    let texts = await textsFor(anaVisit.id);
    check("a confirmed booking sends one confirmation text", texts.length === 1 && texts[0].type === "appointment_approved" && texts[0].status === "queued", JSON.stringify(texts.map((t) => [t.type, t.status])));
    check("it names the date, the time and the place", /confirmed for .+2\d{3} at .+ at /.test(texts[0]?.message ?? ""), texts[0]?.message);
    check("it never names the service", !/BP|blood pressure/i.test(texts[0]?.message ?? ""));

    console.log("\nStaff reschedule and the resident's own");
    const moved = await reschedule(anaVisit.id, admin, TUE, "10:00");
    check("an admin reschedule succeeds", moved.status === 200, `${moved.status} ${moved.body.message}`);
    await cycle();
    texts = await textsFor(anaVisit.id);
    const movedText = texts.find((text) => text.type === "appointment_rescheduled");
    check("the resident is texted the new and the old time", /moved from .+ to .+10:00 AM/.test(movedText?.message ?? ""), movedText?.message);
    const selfMoved = await reschedule(anaVisit.id, ana, WED, "11:00");
    check("the resident's own reschedule succeeds", selfMoved.status === 200, `${selfMoved.status} ${selfMoved.body.message}`);
    await cycle();
    const ownMove = (await textsFor(anaVisit.id)).filter((text) => text.type === "appointment_rescheduled");
    check("the resident's own reschedule is texted too, with the new and old time", ownMove.length === 2 && /moved from .+10:00 AM to .+/.test(ownMove[1].message), JSON.stringify(ownMove.map((t) => t.message)));

    console.log("\nCancellation, once even when retried");
    const cancelled = await cancel(anaVisit.id, admin);
    check("an admin cancellation succeeds", cancelled.status === 200, `${cancelled.status} ${cancelled.body.message}`);
    const retried = await cancel(anaVisit.id, admin);
    await Promise.all([cycle(), cycle()]);
    const cancelTexts = (await textsFor(anaVisit.id)).filter((text) => text.type === "appointment_cancelled");
    check("the retried cancel changes nothing", retried.status >= 400 || retried.body.appointment?.status === "cancelled", String(retried.status));
    check("exactly one cancellation text, naming the cancelled time", cancelTexts.length === 1 && /on .+ has been cancelled/.test(cancelTexts[0].message), JSON.stringify(cancelTexts.map((t) => t.message)));
    const beaVisit = await bookBp(bea, MON, "10:00", "sms-trigger-bea");
    await cancel(beaVisit.id, bea);
    await cycle();
    const ownCancel = (await textsFor(beaVisit.id)).filter((text) => text.type === "appointment_cancelled");
    check("the resident's own cancellation is texted too", ownCancel.length === 1 && /on .+ has been cancelled/.test(ownCancel[0].message), JSON.stringify(ownCancel.map((t) => t.message)));

    console.log("\nProvider down while booking");
    provider.behavior = "down";
    const outage = await bookBp(bea, TUE, "09:00", "sms-trigger-outage");
    check("the booking still succeeds", outage.status === 201 || outage.status === 200, String(outage.status));
    await cycle();
    const waiting = (await textsFor(outage.id))[0];
    check("its text waits for a retry instead of failing the booking", waiting?.status === "pending" && waiting.errorCode === "network_error" && (await Appointment.findById(outage.id).lean()).status === "confirmed");
    provider.behavior = "ok";
    await cycle(new Date(Date.now() + 10 * 60 * 1000));
    check("the text goes out once the provider is back", (await textsFor(outage.id))[0]?.status === "queued");

    console.log("\nThe resident turns texts off");
    const profile = await request("/profile", { token: ana.token });
    check("the profile shows texts on for an account made before the switch", profile.body.user?.smsNotificationsEnabled === true, JSON.stringify(profile.body.user?.smsNotificationsEnabled));
    check("a value that is not true or false is refused", (await request("/profile/sms-preference", { method: "PUT", token: ana.token, body: { enabled: "no" } })).status === 400);
    check("staff have no texts to turn off", (await request("/profile/sms-preference", { method: "PUT", token: doctor.token, body: { enabled: false } })).status === 403);
    const off = await request("/profile/sms-preference", { method: "PUT", token: ana.token, body: { enabled: false } });
    check("turning texts off succeeds", off.status === 200 && off.body.smsNotificationsEnabled === false && off.body.changed === true, JSON.stringify(off.body));
    const again = await request("/profile/sms-preference", { method: "PUT", token: ana.token, body: { enabled: false } });
    check("saying it twice changes nothing", again.status === 200 && again.body.changed === false);
    const audits = await SystemLog.find({ action: "USER_SMS_PREFERENCE_CHANGED", resourceId: String(ana.user._id) }).lean();
    check("one audit entry, from the resident, without their name", audits.length === 1 && audits[0].metadata.changedBy === "resident" && !audits[0].description.includes(ana.user.fullname));

    const later = await bookBp(ana, WED, "09:00", "sms-trigger-optout");
    const before = provider.sends();
    await cycle();
    const held = (await textsFor(later.id))[0];
    check("a confirmation for an opted-out resident is held back", held?.status === "skipped" && held.errorCode === "sms_opted_out" && provider.sends() === before, JSON.stringify(held && [held.status, held.errorCode]));
    check("the held-back text says why in System Logs", await SystemLog.exists({ action: "SMS_SKIPPED", resourceId: String(held?._id), "metadata.sms.errorCode": "sms_opted_out" }));

    console.log("\nAn admin switches texts for a resident");
    check("staff cannot use the admin switch", (await request(`/admin/users/${ana.user._id}/sms-preference`, { method: "PUT", token: doctor.token, body: { enabled: true } })).status === 403);
    check("a resident cannot use the admin switch", (await request(`/admin/users/${bea.user._id}/sms-preference`, { method: "PUT", token: ana.token, body: { enabled: false } })).status === 403);
    check("staff accounts have no switch", (await request(`/admin/users/${doctor.user._id}/sms-preference`, { method: "PUT", token: admin.token, body: { enabled: false } })).status === 404);
    const on = await request(`/admin/users/${ana.user._id}/sms-preference`, { method: "PUT", token: admin.token, body: { enabled: true } });
    check("an admin turns a resident's texts back on", on.status === 200 && on.body.smsNotificationsEnabled === true && on.body.changed === true);
    const adminAudit = await SystemLog.findOne({ action: "USER_SMS_PREFERENCE_CHANGED", resourceId: String(ana.user._id), "metadata.changedBy": "admin" }).lean();
    check("the admin's change is audited as theirs", String(adminAudit?.userId) === String(admin.user._id));
    const detail = await request(`/users/${ana.user._id}`, { token: admin.token });
    check("the admin's account view shows the switch", detail.body.user?.smsNotificationsEnabled === true || detail.body.data?.smsNotificationsEnabled === true, JSON.stringify(detail.body).slice(0, 200));
    // One active booking per resident, so the held-back visit is cancelled first (her own cancel, texted as usual).
    await cancel(later.id, ana);
    const reopened = await bookBp(ana, WED, "10:00", "sms-trigger-back-on");
    await cycle();
    check("texts flow again once switched back on", (await textsFor(reopened.id))[0]?.status === "queued", JSON.stringify([reopened, await textsFor(reopened.id)]));

    console.log("\nNo wording in System Logs");
    const smsLogs = await SystemLog.find({ action: /^SMS_/ }).lean();
    check("no SMS entry stores the wording", smsLogs.length > 0 && smsLogs.every((log) => log.metadata?.sms?.message === undefined));
    const listed = await request("/system-logs?logType=SMS%20Notifications&limit=100", { token: admin.token });
    const entry = listed.body.logs?.find((log) => log.action === "SMS_ACCEPTED");
    const source = entry && (await SmsMessage.findById(entry.resourceId).lean());
    check("the admin's drawer still shows the wording, read from the text", Boolean(entry?.sms?.message) && entry.sms.message === source?.message);
  } catch (error) {
    check("suite ran without throwing", false, error?.stack);
  }
  await finish(harness, tally);
})();
