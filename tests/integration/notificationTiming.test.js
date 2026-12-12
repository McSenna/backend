"use strict";
// Notices go out when the action commits (an announcement is posted, an
// immunization visit and its place in line are assigned), never on the event
// or visit date. Every name and address here is invented.
process.env.TZ = "Asia/Manila";
const http = require("http");
const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const User = require("../../models/User");
const Announcement = require("../../models/Announcement");
const Notification = require("../../models/Notification");
const Appointment = require("../../models/Appointment");
const Baby = require("../../models/Baby");
const Schedule = require("../../models/VaccineSchedule");
const Dose = require("../../models/ImmunizationDose");
const Device = require("../../models/PushDevice");
const Delivery = require("../../models/PushDelivery");
const Reminder = require("../../models/ImmunizationReminder");
const { runPushCycle } = require("../../services/notification/pushWorker");
const { runAutomaticImmunizationAppointments } = require("../../services/immunization/automaticAppointments");
const { runImmunizationReminders } = require("../../services/immunization/reminderWorker");

const DAY_MS = 86400000;
let deviceSeq = 0;
const sent = [];
const fakeExpo = async (url, options) => {
  const payload = JSON.parse(options.body);
  if (url.endsWith("/send")) {
    sent.push(payload);
    const status = payload.to.includes("stale") ? "error" : "ok";
    const data = status === "ok" ? { status, id: `receipt-${sent.length}` } : { status, details: { error: "DeviceNotRegistered" } };
    return { ok: true, json: async () => ({ data }) };
  }
  return { ok: true, json: async () => ({ data: {} }) };
};
const addDevice = (user, token = null) => {
  deviceSeq += 1;
  return Device.create({
    user: user._id, deviceId: `550e8400-e29b-41d4-a716-${String(446655440000 + deviceSeq).padStart(12, "0")}`,
    pushToken: token ?? `ExpoPushToken[device${deviceSeq}]`, platform: "android", sessionId: `session-${deviceSeq}`, tokenVersion: 0,
    expiresAt: new Date(Date.now() + DAY_MS),
  });
};

const webRequest = (baseUrl, path, { method = "GET", user, body } = {}) =>
  new Promise((resolve, reject) => {
    const token = jwt.sign({ userId: String(user._id), role: user.role, platform: "web" }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const req = http.request(new URL(`${baseUrl}${path}`), {
      method, headers: { "Content-Type": "application/json", "X-Client-Platform": "web", Authorization: `Bearer ${token}` },
    }, (res) => {
      let text = "";
      res.on("data", (chunk) => (text += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: text ? JSON.parse(text) : {} }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });

const announcementTiming = async (check, baseUrl) => {
  const admin = (await createUser("admin")).user;
  const adminCall = (path, options) => webRequest(baseUrl, path, { ...options, user: admin });
  const resident = (await createUser("resident")).user;
  const neighbour = (await createUser("resident")).user;
  const doctor = (await createUser("doctor")).user;
  await addDevice(resident);
  const stale = await addDevice(neighbour, "ExpoPushToken[stale-device]");
  const eventAt = new Date(Date.now() + 9 * DAY_MS).toISOString();
  const body = { title: "Deworming day", message: "Free deworming for children at the health center.", eventAt, location: "Test health center", audience: "Patients" };

  const posted = await adminCall("/admin/announcements", { method: "POST", body: { ...body, requestKey: "post-key-0001" } });
  check("posting an announcement for an event 9 days away succeeds", posted.status === 201, JSON.stringify(posted.body));
  const id = posted.body.announcement?.id;
  const alerts = await Notification.find({ announcement: id }).select("+pushQueued").lean();
  check("its alerts exist the moment it is posted, one per patient", alerts.length === 2 && alerts.every((row) => row.pushQueued === false));
  check("staff outside the audience get none", !alerts.some((row) => String(row.recipient) === String(doctor._id)));
  check("publication time is recorded apart from the event date",
    Math.abs(new Date(posted.body.announcement.publishedAt) - Date.now()) < 60000 && posted.body.announcement.eventAt === eventAt);

  const retried = await adminCall("/admin/announcements", { method: "POST", body: { ...body, requestKey: "post-key-0001" } });
  check("a retried post returns the first announcement", retried.body.announcement?.id === id);
  check("a retried post sends nothing new", (await Notification.countDocuments({ type: "announcement" })) === 2 && (await Announcement.countDocuments()) === 1);

  sent.length = 0;
  await runPushCycle({ fetchImpl: fakeExpo });
  check("one push cycle dispatches it now, not on the event date", sent.filter((m) => m.title === "Announcement").length === 2);
  check("a push tap carries the inbox id that opens it", sent.every((m) => m.data.destination === "notifications" && /^[a-f\d]{24}$/.test(m.data.notificationId)));
  check("an unregistered device is switched off, the post stays up",
    !(await Device.findById(stale._id)).active && Boolean(await Announcement.findById(id)));

  const edited = await adminCall(`/admin/announcements/${id}`, { method: "PATCH", body: { ...body, title: "Deworming day moved indoors" } });
  await adminCall(`/admin/announcements/${id}`, { method: "PATCH", body: { ...body, title: "Deworming day moved indoors" } });
  sent.length = 0;
  await runPushCycle({ fetchImpl: fakeExpo });
  check("edits and repeated saves update inboxes without a new push",
    edited.status === 200 && sent.length === 0 && (await Notification.countDocuments({ announcement: id, title: "Deworming day moved indoors" })) === 2);

  const draft = await adminCall("/admin/announcements", { method: "POST", body: { title: "Clinic hours draft", isDraft: true } });
  check("a draft notifies nobody", draft.status === 201 && (await Notification.countDocuments({ announcement: draft.body.announcement.id })) === 0);
  const publish = { ...body, title: "Clinic hours", isDraft: false };
  const [first, second] = await Promise.all([
    adminCall(`/admin/announcements/${draft.body.announcement.id}`, { method: "PATCH", body: publish }),
    adminCall(`/admin/announcements/${draft.body.announcement.id}`, { method: "PATCH", body: publish }),
  ]);
  check("a double press on Post now publishes once", first.status === 200 && second.status === 200, `${first.status} ${second.status}`);
  check("and each patient gets exactly one alert", (await Notification.countDocuments({ announcement: draft.body.announcement.id })) === 2);

  const failing = await adminCall("/admin/announcements", { method: "POST", body: { title: "Water interruption draft", isDraft: true } });
  const realInsertMany = Notification.insertMany.bind(Notification);
  Notification.insertMany = async (docs, options) => {
    await realInsertMany(docs.slice(0, 1), options);
    throw new Error("simulated outage after the first alert");
  };
  const refused = await adminCall(`/admin/announcements/${failing.body.announcement.id}`, { method: "PATCH", body: { ...body, title: "Water interruption", isDraft: false } });
  const outage = await adminCall("/admin/announcements", { method: "POST", body: { ...body, title: "Never posted" } });
  Notification.insertMany = realInsertMany;
  const kept = await Announcement.findById(failing.body.announcement.id).lean();
  check("a failed publish answers 503 and rolls the partial alerts back",
    refused.status === 503 && outage.status === 503 && (await Notification.countDocuments({ announcement: failing.body.announcement.id })) === 0,
    `${refused.status} ${outage.status} ${await Notification.countDocuments({ announcement: failing.body.announcement.id })}`);
  check("the failed draft stays a draft with the edits kept", kept.isDraft === true && kept.title === "Water interruption");
  check("a failed new post leaves nothing behind", !(await Announcement.findOne({ title: "Never posted" })));
  sent.length = 0;
  await runPushCycle({ fetchImpl: fakeExpo });
  check("rolled-back posts push nothing", !sent.some((m) => /Water|Never/.test(m.body)));
};

const immunizationTiming = async (check, request) => {
    await User.collection.insertOne({_id:new mongoose.Types.ObjectId(),fullname:'Synthetic available midwife',email:'scheduler-midwife@example.test',role:'midwife',status:'active'});
  const motherId = new mongoose.Types.ObjectId();
  await User.collection.insertOne({
    _id: motherId, email: "timing-mother@example.test", fullname: "Fictional mother", role: "resident",
    verified: true, status: "active", verificationMethod: "master_list", masterResidentId: "TIMING-MOTHER",
  });
  const mother = await User.findById(motherId);
  await addDevice(mother);
  await Schedule.create({
    version: "timing-test", title: "Test only", source: "Test only", effectiveOn: "2026-01-01", activationStatus: "active",
    dueWindowDays: 7, reminderDays: [7, 1, 0], slots: [{ key: "w6", label: "6 weeks", days: 42 }],
    vaccines: [{ key: "a", name: "Test A", doses: [{ key: "a1", label: "Dose 1", slot: "w6" }] }],
  });
  const baby = await Baby.create({
    motherMasterResidentId: "TIMING-MOTHER", name: "Fictional baby", dateOfBirth: "2026-09-20",
    scheduleVersion: "timing-test", createdBy: motherId, requestKey: "timing-baby",
  });
  // Visits are booked 7 days before their Thursday (2026-11-25), so the 11-05 visit is assigned on 10-29.
  const now = new Date("2026-10-29T01:00:00Z");

  const realUpdateOne = Notification.updateOne.bind(Notification);
  Notification.updateOne = async () => { throw new Error("simulated inbox outage"); };
  await runAutomaticImmunizationAppointments({ now });
  Notification.updateOne = realUpdateOne;
  check("a failed assignment leaves no visit and no notice",
    (await Appointment.countDocuments({ immunizationBabyId: baby._id })) === 0 && (await Notification.countDocuments({ recipient: motherId })) === 0);

  await Promise.all([runAutomaticImmunizationAppointments({ now }), runAutomaticImmunizationAppointments({ now })]);
  const visit = await Appointment.findOne({ immunizationBabyId: baby._id }).lean();
  const notices = await Notification.find({ recipient: motherId, type: "appointment_confirmed" }).lean();
  check("the visit is a week away", visit && visit.slotStart - now > 6 * DAY_MS, visit?.slotStart?.toISOString());
  check("the parent's confirmation is written when the visit is assigned, once despite two runs",
    notices.length === 1 && String(notices[0].appointment) === String(visit._id));
  check("it gives the date, time, queue number, place and what to bring",
    /Thu, Nov 5, 2026/.test(notices[0].body) && /8:00/.test(notices[0].body) && /Queue number: Q001\./.test(notices[0].body) && /health booklet/.test(notices[0].body), notices[0].body);
  check("it never names the child", !notices[0].body.includes("Fictional baby"));
  check("no reminder fires this early, so the notice is not a reminder", (await Reminder.countDocuments({ babyId: baby._id, status: "delivered" })) === 0);

  await runImmunizationReminders({ now: new Date(now.getTime() + DAY_MS) });
  check("later runs and record updates do not repeat it",
    (await Notification.countDocuments({ recipient: motherId, type: "appointment_confirmed" })) === 1);

  sent.length = 0;
  await runPushCycle({ fetchImpl: fakeExpo });
  const push = sent.find((m) => m.title === "Appointment");
  check("the push goes out now and stays discreet on the lock screen",
    push?.body === "Your appointment is confirmed for Nov 5, 2026 at 8:00 AM (Asia/Manila).", push?.body);
  await runImmunizationReminders({ now: new Date(now.getTime() + 2 * 60 * 60 * 1000) });
  check("the booking day brings one message, not also the 7-day reminder",
    (await Notification.countDocuments({ recipient: motherId, type: "immunization_reminder" })) === 0);
  await runImmunizationReminders({ now: new Date("2026-11-04T01:00:00Z") });
  check("the day-before reminder still arrives separately",
    (await Notification.countDocuments({ recipient: motherId, type: "immunization_reminder" })) === 1);

  const midwife = await createUser("midwife");
  const parent = await createUser("resident");
  const pending = await Appointment.create({ resident: parent.user._id, consultationType: "immunization", ageTier: 0, prioritySortKey: 0, status: "pending" });
  const placed = await request(`/appointments/${pending._id}/assign`, { method: "PATCH", token: midwife.token, body: {} });
  const told = await Notification.find({ recipient: parent.user._id, appointment: pending._id }).lean();
  check("staff placing a waiting request confirms it once, with its queue number",
    placed.status === 200 && told.length === 1 && /Queue number: Q\d{3}\./.test(told[0].body), JSON.stringify(told.map((row) => row.body)));
  check("the midwife's own copy still arrives", (await Notification.countDocuments({ recipient: midwife.user._id, appointment: pending._id })) === 1);
  const again = await request(`/appointments/${pending._id}/assign`, { method: "PATCH", token: midwife.token, body: {} });
  check("a repeated placement is refused and tells nobody again",
    again.status === 409 && (await Notification.countDocuments({ recipient: parent.user._id, appointment: pending._id })) === 1);
};

const workerThroughput = async (check) => {
  const busy = (await createUser("resident")).user;
  await addDevice(busy);
  await Notification.insertMany(Array.from({ length: 250 }, (_, i) => ({ recipient: busy._id, type: "announcement", title: `Bulk ${i}`, body: "Bulk test" })));
  sent.length = 0;
  await Promise.all([runPushCycle({ fetchImpl: fakeExpo }), runPushCycle({ fetchImpl: fakeExpo })]);
  const bulk = sent.filter((m) => m.body === "Bulk test");
  check("a 250-recipient post is dispatched in one cycle, not 20 at a time", bulk.length === 250, `sent ${bulk.length}`);
  check("two workers at once never send the same notice twice", new Set(bulk.map((m) => m.data.notificationId)).size === bulk.length);
  check("nothing is left queued", (await Notification.countDocuments({ pushQueued: false })) === 0);
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await Promise.all([Device.init(), Delivery.init(), Notification.init(), Announcement.init(), Appointment.init(), Baby.init(), Dose.init(), Schedule.init(), Reminder.init()]);
    console.log("\nAnnouncements");
    await announcementTiming(check, harness.baseUrl);
    console.log("\nImmunization assignment and queue");
    await immunizationTiming(check, harness.request);
    console.log("\nPush worker");
    await workerThroughput(check);
  } catch (error) {
    check("suite completed", false, error.stack);
  }
  await finish(harness, tally);
})();
