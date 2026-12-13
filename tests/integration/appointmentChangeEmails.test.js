"use strict";

// Cancel and reschedule emails, end to end through the real endpoints. Brevo
// is replaced by a fetch stub, so nothing leaves the machine; every key,
// address and name here is invented. Set before the harness loads .env, which
// never overrides a variable that is already set.
Object.assign(process.env, {
  EMAIL_ENABLED: "true",
  EMAIL_PROVIDER: "brevo",
  BREVO_API_KEY: "test-brevo-key-do-not-log",
  BREVO_SENDER_EMAIL: "sender@maslogcare.test",
});

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const { formatAppointmentDetails } = require("../../services/appointment/notifications");

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";
const NOT_YOU = "Did not make this change?";
const iso = (date) => new Date(date).toISOString();
const dayLabel = (dateKey, time) => formatAppointmentDetails(localAt(dateKey, time)).date;

let brevo = "accept";
let emails = [];
global.fetch = async (url, init) => {
  if (url !== BREVO_URL) throw new Error(`Unexpected outbound request to ${url}`);
  const body = JSON.parse(init.body);
  emails.push({ to: body.to[0].email, subject: body.subject, text: body.textContent });
  if (brevo === "throw") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  if (brevo === "fail") return new Response(JSON.stringify({ message: "outage" }), { status: 500 });
  return new Response(JSON.stringify({ messageId: "<id@relay.test>" }), { status: 201 });
};

// Emails go out after the response, so the checks wait for them.
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nextEmail = async () => {
  for (let waited = 0; waited < 3000 && emails.length === 0; waited += 20) await pause(20);
  const sent = emails;
  emails = [];
  return sent;
};
const nothingSent = async () => {
  await pause(400);
  const sent = emails;
  emails = [];
  return sent.length === 0;
};

const run = async ({ request }, check) => {
  const doctor = await createUser("doctor");
  const admin = await createUser("admin");
  const [ana, bea, cara, dee] = [await createUser("resident"), await createUser("resident"), await createUser("resident"), await createUser("resident")];
  await createUser('bhw');
  await require('../../models/User').updateMany({role:'resident'},{$set:{preConsultationStatus:'completed'}});
  const MON = upcomingDateKey(1, 1);
  const TUE = upcomingDateKey(2, 1);
  const THU = upcomingDateKey(4, 1);

  // A BP booking is confirmed at once and emails its own confirmation, cleared here so it is not mistaken for a change email.
  const bookBp = async (who, dateKey, time, key) => {
    const { body } = await request("/appointments", {
      method: "POST",
      token: who.token,
      body: { consultationType: "bp_checking", description: "Monthly reading", requestKey: key },
    });
    const confirmations = await nextEmail();
    check(`booking ${key} is confirmed by its own email`, confirmations.length === 1 && confirmations[0].subject === "MaslogCare – Your Appointment is Confirmed");
    return body.appointment;
  };
  const cancel = (id, who) => request(`/appointments/${id}/cancel`, { method: "PATCH", token: who.token, body: { reason: "Schedule conflict" } });
  const reschedule = (id, who, body) => request(`/appointments/${id}/reschedule`, { method: "PATCH", token: who.token, body });

  console.log("\nA resident moves a BP visit");
  const anaBp = await bookBp(ana, MON, "09:00", "change-email-ana");
  const moved = await reschedule(anaBp._id, ana, {requestKey:"email-replacement-ana"});
  check("the reschedule succeeds", moved.status === 200, `${moved.status} ${moved.body.message}`);
  const originalDetails=formatAppointmentDetails(anaBp.slotStart);
  const movedDetails=formatAppointmentDetails(moved.body.appointment.slotStart);
  const [movedEmail, ...extraMoved] = await nextEmail();
  check("one rescheduled email goes to the account holder", movedEmail?.to === ana.user.email && extraMoved.length === 0 && movedEmail.subject === "MaslogCare – Appointment Rescheduled", movedEmail?.subject);
  check(
    "it names the service, the new time and the time it left",
    movedEmail?.text.includes("Your BP Checking appointment has been rescheduled") &&
      movedEmail.text.includes(`Date: ${movedDetails.date}`) && movedEmail.text.includes(`Time: ${movedDetails.time}`) &&
      movedEmail.text.includes(`Previous schedule: ${originalDetails.date} at ${originalDetails.time}`) &&
      movedEmail.text.includes("Location: Barangay Maslog health center"),
    movedEmail?.text
  );
  check("it asks the holder to report a change they did not make", movedEmail?.text.includes(NOT_YOU));

  console.log("\nThe resident cancels it");
  const cancelled = await cancel(anaBp._id, ana);
  check("the cancellation succeeds", cancelled.status === 200 && cancelled.body.appointment.status === "cancelled");
  const [cancelEmail, ...extraCancel] = await nextEmail();
  check("one cancelled email goes to the account holder", cancelEmail?.to === ana.user.email && extraCancel.length === 0 && cancelEmail.subject === "MaslogCare – Appointment Cancelled", cancelEmail?.subject);
  check(
    "it names the time that was given up and the reason",
    cancelEmail?.text.includes("Your BP Checking appointment has been cancelled.") &&
      cancelEmail.text.includes(`Date: ${movedDetails.date}`) && cancelEmail.text.includes(`Time: ${movedDetails.time}`) &&
      cancelEmail.text.includes("Reason: Schedule conflict") && cancelEmail.text.includes(NOT_YOU) &&
      !/undefined|null|1970/.test(cancelEmail.text),
    cancelEmail?.text
  );
  const again = await cancel(anaBp._id, ana);
  check("a repeated cancel sends no second email", again.status === 200 && (await nothingSent()));

  console.log("\nAn admin cancels for the resident");
  const beaBp = await bookBp(bea, MON, "10:00", "change-email-bea");
  const byAdmin = await cancel(beaBp._id, admin);
  check("the admin cancellation succeeds", byAdmin.status === 200, `${byAdmin.status} ${byAdmin.body.message}`);
  const [adminEmail] = await nextEmail();
  check("the email goes to the resident, not the admin", adminEmail?.to === bea.user.email);
  check("it does not ask the resident about a change staff made", adminEmail && !adminEmail.text.includes(NOT_YOU), adminEmail?.text);

  console.log("\nA request cancelled before it had a time");
  const queued = await Appointment.create({ resident: bea.user._id, consultationType: "consultation", ageTier: 4, prioritySortKey: 4, statusHistory: [{ status: "pending", timestamp: new Date() }] });
  check("the request is withdrawn", (await cancel(queued._id, bea)).status === 200);
  const [queuedEmail] = await nextEmail();
  check(
    "the email says the request was cancelled, with no invented date or doctor",
    queuedEmail?.text.includes("Your Consultation appointment request has been cancelled.") && !/Date:|Time:|Doctor:|Location:/.test(queuedEmail.text),
    queuedEmail?.text
  );

  console.log("\nA resident moves a mission visit");
  const mission = (await request("/mission-schedule", { method: "POST", token: doctor.token, body: { date: THU, categories: [{ categoryKey: "consultation", durationMinutes: 20 }] } })).body.missionSchedule;
  const visit = await Appointment.create({
    resident: cara.user._id, consultationType: "consultation", status: "confirmed", ageTier: 6, prioritySortKey: 6,
    missionSchedule: mission._id, assignedCategoryKey: "consultation", assignedDurationMinutes: 20, assignedBy: doctor.user._id,
    slotStart: localAt(THU, "11:00"), slotEnd: localAt(THU, "11:20"), approvedAt: new Date(),
    statusHistory: [{ status: "confirmed", timestamp: new Date() }],
  });
  const nextDay=new Date(localAt(THU,'00:00'));nextDay.setDate(nextDay.getDate()+1);
  const nextKey=require('../../services/immunization/weeklyCalendar').dayKeyOf(nextDay);
  await request('/mission-schedule',{method:'POST',token:doctor.token,body:{date:nextKey,categories:[{categoryKey:'consultation',durationMinutes:20}],startTime:'08:00',endTime:'09:00'}});
  const missionMove = await reschedule(visit._id,cara,{requestKey:'email-mission-replacement'});
  check("the mission reschedule succeeds", missionMove.status === 200, `${missionMove.status} ${missionMove.body.message}`);
  const missionEmails = await nextEmail();
  const missionEmail=missionEmails.find(email=>email.subject==="MaslogCare – Appointment Rescheduled");
  check(
    "the email names the doctor and both times",
    missionEmail?.to === cara.user.email && missionEmail.text.includes(`Doctor: ${doctor.user.fullname}`) &&
      missionEmail.text.includes("Time: 8:00 AM") && missionEmail.text.includes("at 11:00 AM"),
    missionEmail?.text
  );
  await nothingSent();
  const sameTime = await reschedule(visit._id,cara,{requestKey:"email-mission-replacement"});
  check("a repeated request for the same time sends no second email", sameTime.status === 200 && (await nothingSent()), `${sameTime.status}`);

  console.log("\nRefused changes send nothing");
  const deeBp = await bookBp(dee, MON, "11:00", "change-email-dee");
  check("another resident cannot cancel it, and no email goes out", (await cancel(deeBp._id, cara)).status === 403 && (await nothingSent()));
  await Appointment.updateOne({ _id: deeBp._id }, { $set: { status: "completed" } });
  check("a completed visit cannot be cancelled, and no email goes out", (await cancel(deeBp._id, dee)).status === 409 && (await nothingSent()));
  await Appointment.updateOne({ _id: deeBp._id }, { $set: { status: "confirmed" } });

  console.log("\nA mail failure never undoes the change");
  brevo = "fail";
  const outage = await cancel(deeBp._id, dee);
  const attempted = await nextEmail();
  const storedAfterOutage = await Appointment.findById(deeBp._id).lean();
  check("Brevo refusing the email still cancels the visit", outage.status === 200 && storedAfterOutage.status === "cancelled" && attempted.length === 1);
  brevo = "accept";
  const deeSecond = await bookBp(dee, TUE, "11:00", "change-email-dee-2");
  brevo = "throw";
  const network = await reschedule(deeSecond._id,dee,{requestKey:"email-network-replacement"});
  check("a network failure still reschedules the visit", network.status === 200 && (await nextEmail()).length === 1, `${network.status}`);
  brevo = "accept";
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
