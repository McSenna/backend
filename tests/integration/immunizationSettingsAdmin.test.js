"use strict";
// The immunization day setting and the admin vaccine schedule editor (kape, 2026-11-28):
// the day stays Thursday until the designated admin changes it; automatic visits follow the
// new day; schedule edits apply in place to every baby; recorded doses cannot be removed.
// Every person and baby here is invented. Runs on the in-memory database, never Atlas.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const h = require("./helpers/masterListHarness");
const User = require("../../models/User");
const Baby = require("../../models/Baby");
const Dose = require("../../models/ImmunizationDose");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const Notification = require("../../models/Notification");
const SystemLog = require("../../models/SystemLog");
const { initializeImmunization } = require("../../services/immunization/initialize");
const { ensureInitialSchedule } = require("../../services/immunization/registry");
const { runImmunizationAppointmentSync, runAutomaticImmunizationAppointments } = require("../../services/immunization/automaticAppointments");
const { addDays, todayManila } = require("../../services/immunization/calendar");
const { getCategory } = require("../../config/consultationCategories");
const { setImmunizationWeekday } = require("../../config/immunizationDay");

const ENV_KEY = "RESIDENT_WEB_ACCESS_ADMIN_ID";
const BROWSER = { Origin: "http://localhost:8081", "Sec-Fetch-Mode": "cors" };
const password = "SyntheticPassword123!";
let serial = 0;
const account = (role, extra = {}) => {
  serial += 1;
  return User.create({
    fullname: `Synthetic ${serial}`, email: `settings${serial}@maslogcare.test`, password, role,
    status: role === "resident" ? "approved" : "active", verified: true, gender: "female",
    dateOfBirth: new Date("1990-01-01"), address: "Test address", ...extra,
  });
};
const as = (user) => ({ ...h.asAdmin(user), ...BROWSER });
const call = (user, path, method = "GET", body) => h.request(path, { method, headers: as(user), body });
const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();

const run = async () => {
  await h.setup();
  await Promise.all([Baby, Dose, Schedule, Appointment, Notification, SystemLog].map((model) => model.init()));
  await initializeImmunization();
  const seed = await ensureInitialSchedule();
  await Schedule.updateOne({ _id: seed._id }, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });

  const kape = await account("admin", { fullname: "Synthetic designated admin" });
  const otherAdmin = await account("admin");
  const midwife = await account("midwife");
  process.env[ENV_KEY] = String(kape._id);
  const mother = await account("resident", { masterResidentId: "SETTINGS-1", verificationMethod: "master_list" });

  // 1. Default: Thursday, readable by every signed-in role; admins also see the impact.
  const asResident = await h.request("/immunization/settings", { headers: { Authorization: `Bearer ${h.tokenFor(mother, "mobile")}`, "User-Agent": "okhttp/4.9.2", "X-Client-Platform": "mobile" } });
  assert.equal(asResident.status, 200, JSON.stringify(asResident.body));
  assert.equal(asResident.body.settings.weekday, 4, "Thursday until someone changes it");
  assert.equal(asResident.body.settings.impact, undefined, "a resident gets the day only");
  const asOther = await call(otherAdmin, "/immunization/settings");
  assert.equal(asOther.body.settings.canEdit, undefined, "another admin gets the day only, like every role (2026-12-10)");
  assert.equal((await call(kape, "/immunization/settings")).body.settings.canEdit, true);

  // 2. Only the designated admin saves; the refusal is audited.
  const refused = await call(otherAdmin, "/immunization/settings", "PUT", { weekday: 3, revision: 0 });
  assert.equal(refused.status, 403, JSON.stringify(refused.body));
  assert.equal(refused.body.code, "IMMUNIZATION_SETTINGS_ADMIN_REQUIRED");
  assert.equal(await SystemLog.countDocuments({ action: "IMMUNIZATION_SETTINGS_DENIED" }), 1);
  assert.equal((await call(midwife, "/immunization/settings", "PUT", { weekday: 3, revision: 0 })).status, 403, "staff never reach it");
  assert.equal((await call(kape, "/immunization/settings", "PUT", { weekday: 7, revision: 0 })).status, 400, "not a day of the week");
  assert.equal((await call(kape, "/immunization/settings", "PUT", { weekday: "3", revision: 0 })).status, 400, "a number, never text");

  // A baby a month old: the 6-week doses fall due 12 days from now, booked on a Thursday.
  const today = todayManila();
  const born = addDays(today, -30);
  const baby = await Baby.create({ motherMasterResidentId: "SETTINGS-1", name: "Fictional baby", dateOfBirth: born, scheduleVersion: seed.version, createdBy: midwife._id, requestKey: `settings-${new mongoose.Types.ObjectId()}` });
  for (const doseKey of ["bcg-1", "hepb-1"]) {
    await Dose.create({ babyId: baby._id, doseKey, state: "administered", workflowStatus: "completed", administeredOn: born, recordedBy: midwife._id, scheduleVersion: seed.version });
  }
  const live = async () =>
    (await Appointment.find({ immunizationBabyId: baby._id, source: "auto_immunization", status: { $in: ["confirmed", "rescheduled"] } }).lean())
      .map((row) => ({ day: todayManila(row.slotStart), keys: row.immunizationDoseKeys }));
  await runImmunizationAppointmentSync(baby._id);
  let visits = await live();
  assert.equal(visits.length, 1);
  assert.equal(weekdayOf(visits[0].day), 4, "booked on the default Thursday");
  assert.ok(visits[0].day >= addDays(born, 42), "never before the baby reaches six weeks");
  const noticesBefore = await Notification.countDocuments({ recipient: mother._id, type: "appointment_confirmed" });

  // 3. Kape moves immunization to Wednesday: saved, audited, applied at once; prenatal swaps.
  const moved = await call(kape, "/immunization/settings", "PUT", { weekday: 3, revision: 0 });
  assert.equal(moved.status, 200, JSON.stringify(moved.body));
  assert.equal(moved.body.settings.weekday, 3);
  assert.equal(moved.body.settings.revision, 1);
  assert.deepEqual(getCategory("immunization").serviceWeekdays, [3]);
  assert.deepEqual(getCategory("prenatal").serviceWeekdays, [1, 2, 4, 5, 6], "prenatal reopens Thursday and closes Wednesday");
  assert.match(getCategory("prenatal").closedWeekdayReasons[3], /unavailable on Wednesdays/);
  const log = await SystemLog.findOne({ action: "IMMUNIZATION_DAY_CHANGED" }).lean();
  assert.deepEqual([log.metadata.previousWeekday, log.metadata.newWeekday], [4, 3]);
  const stale = await call(kape, "/immunization/settings", "PUT", { weekday: 5, revision: 0 });
  assert.equal(stale.status, 409, "a stale page cannot overwrite a newer change");

  // Sunday is a choice too (kape, 2026-11-28): immunization moves there, prenatal keeps Monday to Saturday.
  const sunday = await call(kape, "/immunization/settings", "PUT", { weekday: 0, revision: 1 });
  assert.equal(sunday.status, 200, JSON.stringify(sunday.body));
  assert.deepEqual(getCategory("immunization").serviceWeekdays, [0]);
  assert.deepEqual(getCategory("prenatal").serviceWeekdays, [1, 2, 3, 4, 5, 6]);
  await runAutomaticImmunizationAppointments();
  assert.equal(weekdayOf((await live())[0].day), 0, "the automatic visit moves to a Sunday");
  const back = await call(kape, "/immunization/settings", "PUT", { weekday: 3, revision: 2 });
  assert.equal(back.status, 200, JSON.stringify(back.body));

  // The watcher's re-plan moves the automatic visit onto a Wednesday and tells the mother.
  await runAutomaticImmunizationAppointments();
  visits = await live();
  assert.equal(visits.length, 1, "still one visit, never a duplicate");
  assert.equal(weekdayOf(visits[0].day), 3, "moved to Wednesday");
  assert.ok(visits[0].day >= addDays(born, 42), "still not before six weeks");
  assert.ok((await Notification.countDocuments({ recipient: mother._id, type: "appointment_confirmed" })) > noticesBefore, "the mother hears about the new day");

  // 4. The schedule editor: since 2026-12-10 it is part of the Kape-only appointment automation
  // controller, so other admins are refused the read too; Kape reads it with recorded doses.
  const refusedRead = await call(otherAdmin, "/immunization/schedule");
  assert.equal(refusedRead.status, 403, JSON.stringify(refusedRead.body));
  assert.equal(refusedRead.body.code, "APPOINTMENT_AUTOMATION_ADMIN_REQUIRED");
  const view = await call(kape, "/immunization/schedule");
  assert.equal(view.status, 200, JSON.stringify(view.body));
  assert.equal(view.body.canEdit, true);
  assert.deepEqual([...view.body.schedule.recordedDoses].sort(), ["bcg-1", "hepb-1"]);
  assert.equal((await call(midwife, "/immunization/schedule")).status, 403, "admin screen only");
  const { schedule } = (await call(kape, "/immunization/schedule")).body;
  const edit = (change, revision = schedule.revision) => {
    const copy = JSON.parse(JSON.stringify({ version: schedule.version, revision, slots: schedule.slots, vaccines: schedule.vaccines }));
    change(copy);
    return call(kape, "/immunization/schedule", "PUT", copy);
  };
  assert.equal((await call(otherAdmin, "/immunization/schedule", "PUT", { ...schedule })).status, 403);

  // A recorded dose cannot be removed; an unrecorded one can. Ages and gaps change in place.
  const noBcg = await edit((copy) => { copy.vaccines = copy.vaccines.filter((vaccine) => vaccine.key !== "bcg"); });
  assert.equal(noBcg.status, 400, JSON.stringify(noBcg.body));
  assert.match(noBcg.body.message, /already recorded/);
  const backwards = await edit((copy) => { copy.vaccines.find((v) => v.key === "mmr").doses[1].slot = "w6"; });
  assert.equal(backwards.status, 400, "dose 2 cannot come younger than dose 1");
  const saved = await edit((copy) => {
    copy.slots.find((slot) => slot.key === "w6").days = 49;
    copy.vaccines.find((v) => v.key === "penta").minIntervalDays = 35;
    copy.vaccines.find((v) => v.key === "ipv").doses.pop();
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.schedule.revision, 1);
  const stored = await Schedule.findById(seed._id).lean();
  assert.equal(stored.slots.find((slot) => slot.key === "w6").days, 49);
  assert.equal(stored.vaccines.find((v) => v.key === "ipv").doses.length, 1, "IPV 2 removed");
  assert.equal(await SystemLog.countDocuments({ action: "VACCINE_SCHEDULE_UPDATED" }), 1);
  assert.equal((await edit(() => {}, 0)).status, 409, "a stale schedule page cannot overwrite");

  // Every baby on the schedule follows the edit: six weeks is now seven.
  await runImmunizationAppointmentSync(baby._id);
  visits = await live();
  assert.equal(visits.length, 1);
  assert.ok(visits[0].day >= addDays(born, 49), "re-planned from the edited age");
  assert.equal(weekdayOf(visits[0].day), 3);

  // A restart never undoes an edit, even on a schedule awaiting verification.
  await Schedule.updateOne({ _id: seed._id }, { $set: { activationStatus: "pending_verification" } });
  await ensureInitialSchedule();
  assert.equal((await Schedule.findById(seed._id).lean()).vaccines.find((v) => v.key === "penta").minIntervalDays, 35);

  // Reading never writes (2026-11-28 loop: each read bumped updatedAt, the realtime publisher told
  // admin pages to reload, and their reload read again, forever).
  const watch = Schedule.watch();
  const seen = [];
  watch.on("change", (change) => seen.push(change));
  await new Promise((resolve) => setTimeout(resolve, 200));
  await call(kape, "/immunization/schedule");
  await call(otherAdmin, "/immunization/schedule");
  await call(kape, "/immunization/settings");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await watch.close();
  assert.equal(seen.length, 0, `a read wrote to the schedule: ${JSON.stringify(seen.map((change) => change.updateDescription))}`);

  // The publisher announces only what the screens show, never a bare updatedAt bump.
  const broadcastModule = require("../../realtime/broadcast");
  const sent = [];
  const realResync = broadcastModule.resync;
  const realBroadcast = broadcastModule.broadcast;
  broadcastModule.resync = (...args) => sent.push(["resync", ...args]);
  broadcastModule.broadcast = (...args) => sent.push(["broadcast", ...args]);
  const publisherPath = require.resolve("../../realtime/publishers/immunizationSettings");
  delete require.cache[publisherPath];
  const [dayPublisher, schedulePublisher] = require(publisherPath);
  const id = String(seed._id);
  await schedulePublisher.publish([{ id, action: "updated", updatedKeys: ["updatedAt"] }]);
  await dayPublisher.publish([{ id: "immunization", action: "updated", updatedKeys: ["updatedAt"] }]);
  assert.equal(sent.length, 0, "an updatedAt-only write is not announced");
  await schedulePublisher.publish([{ id, action: "updated", updatedKeys: ["vaccines", "revision", "updatedAt"] }]);
  await dayPublisher.publish([{ id: "immunization", action: "updated", updatedKeys: ["weekday", "revision"] }]);
  assert.deepEqual(sent.map(([kind, resource]) => `${kind}:${resource}`), ["resync:immunizationSettings", "broadcast:immunizationSettings"]);
  broadcastModule.resync = realResync;
  broadcastModule.broadcast = realBroadcast;
  delete require.cache[publisherPath];

  setImmunizationWeekday(4);
  console.log("immunizationSettingsAdmin: all checks passed");
};

run()
  .catch((error) => { console.error(error); process.exitCode = 1; })
  .finally(async () => { delete process.env[ENV_KEY]; await h.teardown(); process.exit(process.exitCode || 0); });
