"use strict";

// Staff accounts, provider profiles and the mission's doctor on duty.
// Brevo is stubbed, so no real email is sent. Every person here is invented.
process.env.EMAIL_ENABLED = "true";
process.env.EMAIL_PROVIDER = "brevo";
process.env.BREVO_API_KEY = "test-brevo-key";
process.env.BREVO_SENDER_EMAIL = "sender@maslogcare.test";

const { createChecker, startHarness, createUser, upcomingDateKey, finish } = require("./helpers/appointmentHarness");
const User = require("../../models/User");
const ProviderProfile = require("../../models/ProviderProfile");
const PasswordReset = require("../../models/PasswordReset");
const SystemLog = require("../../models/SystemLog");
const MissionSchedule = require("../../models/MissionSchedule");
const Notification = require("../../models/Notification");

const GENERAL = { categoryKey: "general_checkup", durationMinutes: 20 };
const sent = [];
const codes = [];
const emailWorks = () => {
  global.fetch = async (_url, init) => {
    sent.push(JSON.parse(init.body).to[0].email);
    codes.push(String(JSON.parse(init.body).textContent ?? "").match(/\b\d{6}\b/)?.[0] ?? null);
    return new Response(JSON.stringify({ messageId: "synthetic" }), { status: 201 });
  };
};
const emailFails = () => {
  global.fetch = async () => new Response(JSON.stringify({ code: "unauthorized" }), { status: 401 });
};

const staffBody = (extra = {}) => ({
  fullname: "Synthetic Ana Cruz",
  email: "ana.cruz@maslogcare.test",
  gender: "female",
  dateOfBirth: "1988-03-02",
  role: "doctor",
  profile: { displayTitle: "Dr.", specialty: "pediatrics", services: ["general_checkup"] },
  ...extra,
});

const accountChecks = async ({ request }, check, admin) => {
  const create = (body, token = admin.token) => request("/admin/staff", { method: "POST", token, body });

  console.log("\nAdmins add staff accounts with a provider profile");
  emailWorks();
  const made = await create(staffBody());
  check("a doctor account is created", made.status === 201 && made.body.setupEmailSent === true, JSON.stringify(made.body));
  const user = await User.findById(made.body.userId).lean();
  check("it is an active doctor at the health center address", user?.role === "doctor" && user.status === "active" && user.verified === true && user.address.length > 0);
  const profile = await ProviderProfile.findOne({ user: made.body.userId }).lean();
  check("its profile holds title, specialty and services", profile?.displayTitle === "Dr." && profile.specialty === "pediatrics" && profile.services.join() === "general_checkup");
  const code = await PasswordReset.findOne({ email: "ana.cruz@maslogcare.test" }).lean();
  check("a setup code was emailed to the new address", Boolean(code) && sent.includes("ana.cruz@maslogcare.test"));
  const log = await SystemLog.findOne({ action: "USER_CREATED", resourceId: made.body.userId }).lean();
  const plainCode = codes[sent.indexOf("ana.cruz@maslogcare.test")];
  check("the creation is logged without the code", Boolean(log) && Boolean(plainCode) && !JSON.stringify(log).includes(plainCode), String(plainCode));

  check("the same email is refused", (await create(staffBody())).status === 409);
  check("the same email in capitals is refused", (await create(staffBody({ email: "ANA.CRUZ@maslogcare.test" }))).status === 409);

  const refusals = [
    ["a resident role", staffBody({ email: "a1@maslogcare.test", role: "resident" })],
    ["a role that does not exist", staffBody({ email: "a2@maslogcare.test", role: "nurse" })],
    ["a profile on an admin", staffBody({ email: "a3@maslogcare.test", role: "admin" })],
    ["a service the role does not run", staffBody({ email: "a4@maslogcare.test", profile: { services: ["prenatal"] } })],
    ["a specialty on a midwife", staffBody({ email: "a5@maslogcare.test", role: "midwife", profile: { specialty: "pediatrics" } })],
    ["a future birth date", staffBody({ email: "a6@maslogcare.test", dateOfBirth: "2999-01-01" })],
    ["a password sent by the admin", staffBody({ email: "a7@maslogcare.test", password: "Secret123!" })],
    ["a bad email", staffBody({ email: "not-an-email" })],
  ];
  for (const [name, body] of refusals) check(`${name} is refused`, (await create(body)).status === 400, name);

  const plainAdmin = await create({ ...staffBody({ email: "new.admin@maslogcare.test", role: "admin" }), profile: undefined });
  check("an admin account gets no provider profile", plainAdmin.status === 201 && !(await ProviderProfile.exists({ user: plainAdmin.body.userId })));

  emailFails();
  const unsent = await create(staffBody({ email: "bhw.unsent@maslogcare.test", role: "bhw", profile: {} }));
  check("a failed setup email keeps the account and says so", unsent.status === 201 && unsent.body.setupEmailSent === false && Boolean(await User.exists({ email: "bhw.unsent@maslogcare.test" })));
  emailWorks();

  check("no sign-in is refused", (await request("/admin/staff", { method: "POST", body: staffBody({ email: "x@maslogcare.test" }) })).status === 401);
  for (const role of ["doctor", "midwife", "bhw", "resident"]) {
    const other = await createUser(role);
    check(`a ${role} cannot add staff`, (await create(staffBody({ email: `x.${role}@maslogcare.test` }), other.token)).status === 403);
    check(`a ${role} cannot list providers`, (await request("/admin/providers", { token: other.token })).status === 403);
  }
  return made.body.userId;
};

const profileChecks = async ({ request }, check, admin, anaId) => {
  console.log("\nThe provider list and profile edits");
  const seededDoctor = await createUser("doctor");
  const listed = await request("/admin/providers?role=doctor", { token: admin.token });
  const rows = listed.body.providers ?? [];
  const seededRow = rows.find((row) => row.id === String(seededDoctor.user._id));
  check("only doctors are listed under the doctor filter", listed.status === 200 && rows.length > 0 && rows.every((row) => row.role === "doctor"));
  check("an account with no saved profile reads as the role's defaults", seededRow?.profile.saved === false && seededRow.profile.services.join() === "general_checkup,consultation" && seededRow.profile.active === true);
  check("no password or token field is sent", !JSON.stringify(listed.body).includes("password") && !JSON.stringify(listed.body).includes("tokenVersion"));
  const all = (await request("/admin/providers", { token: admin.token })).body;
  check("admins and residents are not providers", all.providers.every((row) => ["doctor", "midwife", "bhw"].includes(row.role)));
  check("the figures count each role", all.summary.total === all.summary.doctor + all.summary.midwife + all.summary.bhw && all.summary.doctor >= 2);

  const patch = (id, body, token = admin.token) => request(`/admin/providers/${id}`, { method: "PATCH", token, body });
  const first = await patch(seededDoctor.user._id, { displayTitle: "Dr.", updatedAt: null });
  check("the first save creates the profile", first.status === 200 && first.body.provider.profile.saved === true && first.body.provider.profile.displayTitle === "Dr.");
  check("a second first-save is stale", (await patch(seededDoctor.user._id, { displayTitle: "Dr", updatedAt: null })).status === 409);
  const version = first.body.provider.profile.updatedAt;
  check("a stale version is refused", (await patch(seededDoctor.user._id, { displayTitle: "Dr", updatedAt: "2020-01-01T00:00:00.000Z" })).status === 409);
  check("a service the role does not run is refused", (await patch(seededDoctor.user._id, { services: ["bp_checking"], updatedAt: version })).status === 400);
  check("an unknown field is refused", (await patch(seededDoctor.user._id, { role: "admin", updatedAt: version })).status === 400);
  const off = await patch(seededDoctor.user._id, { active: false, updatedAt: version });
  check("the profile can be set inactive", off.status === 200 && off.body.provider.profile.active === false);
  check("the edit is logged with field names only", Boolean(await SystemLog.findOne({ action: "PROVIDER_PROFILE_UPDATED", "metadata.targetUserId": String(seededDoctor.user._id), "metadata.fields": "active" })));
  check("an admin has no provider profile to edit", (await patch(admin.user._id, { displayTitle: "Dr.", updatedAt: null })).status === 409);
  const inactive = (await request("/admin/providers?profile=inactive", { token: admin.token })).body.providers;
  check("the inactive filter lists the inactive profile only", inactive.length === 1 && inactive[0].id === String(seededDoctor.user._id));

  const anaRow = (await request(`/admin/providers?search=${encodeURIComponent("Ana Cruz")}`, { token: admin.token })).body.providers[0];
  const moved = await request(`/users/${anaId}/role`, { method: "PATCH", token: admin.token, body: { role: "midwife", updatedAt: (await User.findById(anaId).lean()).updatedAt.toISOString() } });
  const afterMove = (await request(`/admin/providers?search=${encodeURIComponent("Ana Cruz")}`, { token: admin.token })).body.providers[0];
  check("a role change still works as before", anaRow?.role === "doctor" && moved.status === 200, JSON.stringify(moved.body));
  check("the profile then reads with the new role's services, no doctor specialty", afterMove?.profile.specialty === null && afterMove.profile.services.join() === "prenatal,immunization");
  await request(`/users/${anaId}/role`, { method: "PATCH", token: admin.token, body: { role: "doctor", updatedAt: (await User.findById(anaId).lean()).updatedAt.toISOString() } });
  return seededDoctor.user._id;
};

const missionChecks = async ({ request }, check, admin, anaId, inactiveDoctorId) => {
  console.log("\nA mission names its doctor on duty");
  const doctor = await createUser("doctor");
  const resident = await createUser("resident", "1990-05-05");
  const options = await request("/mission-doctors", { token: doctor.token });
  const ids = (options.body.doctors ?? []).map((row) => row._id);
  check("the on-duty list holds active doctors only", options.status === 200 && ids.includes(anaId) && !ids.includes(String(inactiveDoctorId)));
  check("the on-duty list sends no email", !JSON.stringify(options.body).includes("@"));
  check("a resident cannot read the on-duty list", (await request("/mission-doctors", { token: resident.token })).status === 403);

  await User.updateOne({_id:resident.user._id},{$set:{preConsultationStatus:"completed"}});
  await request("/appointments", { method: "POST", token: resident.token, body: { consultationType: "general_checkup", description: "Check-up", requestKey: `provider-${Date.now()}` } });
  const mission = (date, body, token = admin.token) =>
    request("/mission-schedule", { method: "POST", token, body: { date, categories: [GENERAL], startTime: "08:00", endTime: "10:00", ...body } });

  check("an inactive doctor cannot be on duty", (await mission(upcomingDateKey(2, 1), { providers: [String(inactiveDoctorId)] })).status === 400);
  check("a resident cannot be on duty", (await mission(upcomingDateKey(2, 1), { providers: [String(resident.user._id)] })).status === 400);
  const named = await mission(upcomingDateKey(2, 1), { providers: [anaId] });
  check("the admin's mission saves the doctor on duty", named.status === 201 && named.body.missionSchedule.providers.map(String).join() === anaId, JSON.stringify(named.body));
  const notice = await Notification.findOne({ recipient: resident.user._id, type: "appointment_confirmed" }).lean();
  check("the confirmation names the doctor on duty, with title", notice?.body.includes("Doctor: Dr. Synthetic Ana Cruz."), notice?.body);
  check("and not the admin who saved the mission", !notice?.body.includes(admin.user.fullname));

  const mine = (await request("/appointments/me", { token: resident.token })).body.appointments?.[0];
  check("the resident's visit carries the doctor on duty by name only", mine?.missionSchedule?.providers?.[0]?.fullname === "Synthetic Ana Cruz" && mine.missionSchedule.providers[0].email === undefined);

  const byDoctor = await mission(upcomingDateKey(3, 1), {}, doctor.token);
  check("a doctor's new mission names that doctor by default", byDoctor.status === 201 && byDoctor.body.missionSchedule.providers.map(String).join() === String(doctor.user._id));
  const byAdmin = await mission(upcomingDateKey(4, 1), {});
  check("an admin's mission without a choice names nobody", byAdmin.status === 201 && byAdmin.body.missionSchedule.providers.length === 0);
  const edited = await request(`/mission-schedule/${byDoctor.body.missionSchedule._id}`, { method: "PATCH", token: doctor.token, body: { startTime: "08:00", endTime: "10:00", categories: [GENERAL] } });
  check("an edit that does not send the field keeps the doctor on duty", edited.status === 200 && (await MissionSchedule.findById(byDoctor.body.missionSchedule._id).lean()).providers.map(String).join() === String(doctor.user._id));
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    const admin = await createUser("admin");
    const anaId = await accountChecks(harness, check, admin);
    const inactiveDoctorId = await profileChecks(harness, check, admin, anaId);
    await missionChecks(harness, check, admin, anaId, inactiveDoctorId);
  } catch (error) {
    check("suite ran without an unexpected error", false, error?.stack);
  }
  await finish(harness, tally);
})();
