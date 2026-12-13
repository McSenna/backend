"use strict";

// Medical records requests end to end: who may do what, nothing released before
// an approval, status moves, one email at most, and honest delivery outcomes.
// Brevo is replaced by a stub on fetch, so no email leaves this machine. Every
// name, address and record here is invented.

process.env.EMAIL_ENABLED = "true";
process.env.EMAIL_PROVIDER = "brevo";
process.env.BREVO_API_KEY = "test-key-not-real";
process.env.BREVO_SENDER_EMAIL = "sender@maslogcare.test";
process.env.RECORD_RELEASE_SECRET = "test-release-secret-0123456789-abcdefghij";
delete process.env.RECORD_EMAIL_ATTACHMENTS;

const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish, DAY_MS } = require("./helpers/appointmentHarness");
const { createBrevoStub } = require("./helpers/brevoStub");
const MedicalRecord = require("../../models/MedicalRecord");
const RecordRequest = require("../../models/RecordRequest");
const RecordReleaseFile = require("../../models/RecordReleaseFile");
const SystemLog = require("../../models/SystemLog");
const User = require("../../models/User");
const { emailVerifiedStamp } = require("../../services/recordRequest/accountEmail");

const brevo = createBrevoStub();
let keyCount = 0;
const newKey = () => `TEST-key-${Date.now()}-${(keyCount += 1)}`;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const recordFor = (resident, provider, serviceType, daysAgo, extra = {}) =>
  MedicalRecord.create({
    resident: resident._id, appointment: new mongoose.Types.ObjectId(), provider: provider._id, providerRole: provider.role,
    serviceType, assessment: "TEST assessment text", diagnosis: "TEST diagnosis", notes: "TEST care team note",
    completedAt: new Date(Date.now() - daysAgo * DAY_MS), ...extra,
  });

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  await Promise.all([RecordRequest.createIndexes(), RecordReleaseFile.createIndexes()]);
  const call = (method, path, token, body) => harness.request(path, { method, token, body });

  // Waits for a background delivery to settle into a final state.
  const settled = async (id) => {
    for (let i = 0; i < 60; i += 1) {
      const request = await RecordRequest.findById(id).lean();
      if (!["preparing", "sending"].includes(request.delivery.state) && request.status !== "approved") return request;
      if (request.status === "approved" && ["failed", "uncertain"].includes(request.delivery.state)) return request;
      await wait(50);
    }
    return RecordRequest.findById(id).lean();
  };

  try {
    const { user: resident, token: residentToken } = await createUser("resident");
    const { user: stranger, token: strangerToken } = await createUser("resident");
    const { user: doctorUser, token: doctor } = await createUser("doctor");
    const { token: midwife } = await createUser("midwife");
    const { token: bhw } = await createUser("bhw");
    const { token: admin } = await createUser("admin");
    await recordFor(resident, doctorUser, "consultation", 10);
    await recordFor(resident, doctorUser, "general_checkup", 400);
    await recordFor(stranger, doctorUser, "consultation", 5, { diagnosis: "TEST stranger diagnosis" });
    const allScope = { mode: "all", services: [] };
    const submit = (token, body) => call("POST", "/record-requests", token, { requestKey: newKey(), scope: allScope, purpose: "personal_copy", ...body });

    console.log("\nOnly residents use the resident side; only doctors and midwives review");
    for (const [role, token] of [["doctor", doctor], ["bhw", bhw], ["admin", admin]]) {
      check(`${role} cannot open the resident side (403)`, (await call("GET", "/record-requests/mine", token)).status === 403);
    }
    for (const [role, token] of [["resident", residentToken], ["bhw", bhw], ["admin", admin]]) {
      check(`${role} cannot open the review queue (403)`, (await call("POST", "/record-requests/review/queue", token, {})).status === 403);
    }
    check("no token is refused (401)", (await call("GET", "/record-requests/mine")).status === 401);

    console.log("\nA verified email comes first");
    const unverified = await submit(residentToken, { confirmEmail: resident.email });
    check("an unverified account cannot submit (400)", unverified.status === 400 && unverified.body.code === "EMAIL_NOT_VERIFIED", JSON.stringify(unverified.body));
    const sentCode = await call("POST", "/record-requests/email-code", residentToken);
    check("a code is sent to the account email", sentCode.status === 200 && sentCode.body.sent === true && brevo.sends.at(-1)?.to === resident.email);
    const code = brevo.sends.at(-1).text.match(/\b(\d{6})\b/)?.[1];
    const wrongCode = code === "000000" ? "111111" : "000000";
    check("a wrong code is refused (400)", (await call("POST", "/record-requests/email-code/verify", residentToken, { code: wrongCode })).status === 400);
    const verified = await call("POST", "/record-requests/email-code/verify", residentToken, { code });
    check("the right code verifies the email", verified.status === 200 && verified.body.email?.verified === true);
    check("the account now holds the proof", Boolean((await User.findById(resident._id).lean()).emailVerifiedAt));
    await User.updateOne({ _id: stranger._id }, { $set: emailVerifiedStamp(stranger.email) });

    console.log("\nSubmitting: validated, once per key, one open request");
    check("a different confirmed email is refused (409)", (await submit(residentToken, { confirmEmail: "other@maslogcare.test" })).status === 409);
    check("a range with no records is refused (400)", (await submit(residentToken, { confirmEmail: resident.email, scope: { mode: "range", from: "2001-01-01", to: "2001-01-31" } })).status === 400);
    check("a future end date is refused (400)", (await submit(residentToken, { confirmEmail: resident.email, scope: { mode: "range", from: "2026-01-01", to: "2999-01-01" } })).status === 400);
    check("'Other' needs details (400)", (await submit(residentToken, { confirmEmail: resident.email, purpose: "other" })).status === 400);
    const key = newKey();
    const body = { requestKey: key, scope: allScope, purpose: "continuing_care", purposeDetails: "TEST purpose detail", confirmEmail: resident.email };
    const [first, second] = await Promise.all([call("POST", "/record-requests", residentToken, body), call("POST", "/record-requests", residentToken, body)]);
    check("a double submit creates one request", [first.status, second.status].sort().join() === "200,201" && first.body.request.id === second.body.request.id, `${first.status},${second.status}`);
    check("only one request is stored", (await RecordRequest.countDocuments({ resident: resident._id })) === 1);
    const id = first.body.request.id;
    check("it starts as submitted", first.body.request.status === "submitted");
    check("a second request while one is open is refused (409)", (await submit(residentToken, { confirmEmail: resident.email })).status === 409);

    console.log("\nResidents reach only their own request");
    check("another resident cannot read it (404)", (await call("GET", `/record-requests/mine/${id}`, strangerToken)).status === 404);
    check("another resident cannot cancel it (404)", (await call("POST", `/record-requests/mine/${id}/cancel`, strangerToken)).status === 404);
    check("a resident cannot open the reviewer detail (403)", (await call("GET", `/record-requests/review/${id}`, residentToken)).status === 403);
    check("a resident cannot approve (403)", (await call("POST", `/record-requests/review/${id}/approve`, residentToken, { revision: 0, confirm: true })).status === 403);

    console.log("\nReview: start, ask for more, decide once");
    const queue = await call("POST", "/record-requests/review/queue", doctor, { view: "waiting" });
    check("the doctor sees it in the queue", queue.body.requests?.some((row) => row.id === id));
    check("the queue row carries no purpose text or diagnosis", !/TEST purpose detail|TEST diagnosis/.test(JSON.stringify(queue.body)));
    check("approving before review starts is refused (409)", (await call("POST", `/record-requests/review/${id}/approve`, doctor, { revision: 0, confirm: true })).status === 409);
    const opened = await call("GET", `/record-requests/review/${id}`, midwife);
    check("the midwife opens the detail", opened.status === 200 && opened.body.request.actions.canStartReview === true);
    check("the detail carries service names and the note limit", Array.isArray(opened.body.request.serviceLabels) && opened.body.request.noteMax === 1000);
    const started = await call("POST", `/record-requests/review/${id}/start`, doctor);
    check("the doctor starts the review", started.status === 200 && started.body.request.status === "under_review");
    check("starting twice is refused (409)", (await call("POST", `/record-requests/review/${id}/start`, midwife)).status === 409);
    const detail = started.body.request;
    check("the reviewer sees the record dates and services", detail.records?.count === 2 && detail.records.items.length === 2);
    check("the reviewer detail carries no record contents", !/TEST diagnosis|TEST care team note|TEST assessment/.test(JSON.stringify(detail)));
    check("asking for more needs a note (400)", (await call("POST", `/record-requests/review/${id}/request-info`, midwife, { revision: detail.revision })).status === 400);
    const asked = await call("POST", `/record-requests/review/${id}/request-info`, midwife, { revision: detail.revision, note: "TEST which clinic is this for?" });
    check("the midwife asks for more information", asked.status === 200 && asked.body.request.status === "more_info_needed");
    const residentView = (await call("GET", `/record-requests/mine/${id}`, residentToken)).body.request;
    check("the resident sees the question and must reply", residentView.requiredAction === "reply" && residentView.messages.some((m) => m.kind === "info_request"));
    check("nothing was prepared or sent", (await RecordReleaseFile.countDocuments()) === 0 && brevo.sends.filter((s) => s.attachments).length === 0);
    check("a reply needs text (400)", (await call("POST", `/record-requests/mine/${id}/reply`, residentToken, { message: " " })).status === 400);
    const replied = await call("POST", `/record-requests/mine/${id}/reply`, residentToken, { message: "TEST for the city hospital" });
    check("the reply resubmits it", replied.status === 200 && replied.body.request.status === "submitted");
    const restarted = (await call("POST", `/record-requests/review/${id}/start`, doctor)).body.request;
    check("approval without confirmation is refused (400)", (await call("POST", `/record-requests/review/${id}/approve`, doctor, { revision: restarted.revision })).status === 400);
    check("approval with a stale revision is refused (409)", (await call("POST", `/record-requests/review/${id}/approve`, doctor, { revision: restarted.revision - 1, confirm: true })).status === 409);
    const [a1, a2] = await Promise.all([
      call("POST", `/record-requests/review/${id}/approve`, doctor, { revision: restarted.revision, confirm: true }),
      call("POST", `/record-requests/review/${id}/deny`, midwife, { revision: restarted.revision, confirm: true, note: "TEST deny" }),
    ]);
    check("of a simultaneous approve and deny, one wins", [a1.status, a2.status].sort().join() === "200,409", `${a1.status},${a2.status}`);
    const decided = await RecordRequest.findById(id).lean();
    check("exactly one decision is recorded, with who and when", decided.decisions.length === 1 && Boolean(decided.decisions[0].by) && Boolean(decided.decisions[0].at));

    if (decided.status === "denied") {
      console.log("  (the deny won the race; approving a fresh request for the delivery checks)");
    }

    console.log("\nNo delivery without the attachment policy");
    let target = decided.status === "approved" ? id : null;
    if (!target) {
      const fresh = await submit(residentToken, { confirmEmail: resident.email });
      target = fresh.body.request.id;
      const s = (await call("POST", `/record-requests/review/${target}/start`, doctor)).body.request;
      await call("POST", `/record-requests/review/${target}/approve`, doctor, { revision: s.revision, confirm: true });
    }
    const blocked = await settled(target);
    check("delivery stops with ATTACHMENTS_NOT_ALLOWED", blocked.delivery.state === "failed" && blocked.delivery.failureCode === "ATTACHMENTS_NOT_ALLOWED", JSON.stringify(blocked.delivery));
    check("the request stays approved, not sent", blocked.status === "approved");
    check("no PDF was stored and no attachment emailed", (await RecordReleaseFile.countDocuments()) === 0 && brevo.sends.filter((s) => s.attachments).length === 0);
    const residentBlocked = (await call("GET", `/record-requests/mine/${target}`, residentToken)).body.request;
    check("the resident sees approved and delayed, never sent", residentBlocked.status === "approved" && residentBlocked.delivery.state === "delayed");

    console.log("\nDelivery: one accepted email, discreet, then the file is gone");
    process.env.RECORD_EMAIL_ATTACHMENTS = "allowed";
    const revisionNow = (await RecordRequest.findById(target).lean()).revision;
    const retried = await call("POST", `/record-requests/review/${target}/retry-delivery`, doctor, { revision: revisionNow });
    check("a retry sends it", retried.status === 200 && retried.body.request.status === "sent", JSON.stringify(retried.body).slice(0, 300));
    const mail = brevo.sends.filter((s) => s.attachments).at(-1);
    check("it went to the verified address", mail?.to === resident.email);
    check("subject and body are discreet", mail && !/consult|checkup|diagnos|prenatal|assessment|care team/i.test(`${mail.subject} ${mail.text}`));
    check("the attachment is a PDF with a plain name", mail?.attachments[0].name.startsWith("maslogcare-document-") && Buffer.from(mail.attachments[0].content, "base64").subarray(0, 5).toString() === "%PDF-");
    const pdfText = await require("./helpers/brevoStub").pdfTextOf(mail.attachments[0].content);
    check("the PDF holds the resident's records", pdfText.includes(resident.fullname) && pdfText.includes("TEST diagnosis"));
    check("the PDF leaves out the care team note and other residents", !pdfText.includes("TEST care team note") && !pdfText.includes("TEST stranger diagnosis"));
    check("the prepared file was destroyed", (await RecordReleaseFile.countDocuments({ request: target })) === 0);
    const sendsBefore = brevo.sends.length;
    check("retrying a sent request is refused (409)", (await call("POST", `/record-requests/review/${target}/retry-delivery`, midwife, { revision: revisionNow + 5 })).status === 409);
    check("and sends nothing", brevo.sends.length === sendsBefore);
    check("a sent request cannot be cancelled (409)", (await call("POST", `/record-requests/mine/${target}/cancel`, residentToken)).status === 409);

    console.log("\nFailures stay visible and retry safely");
    const strangerRequest = (await submit(strangerToken, { confirmEmail: stranger.email })).body.request.id;
    const sr = (await call("POST", `/record-requests/review/${strangerRequest}/start`, midwife)).body.request;
    brevo.respondWith({ status: 500, body: { code: "internal_error", message: "TEST outage" } });
    await call("POST", `/record-requests/review/${strangerRequest}/approve`, midwife, { revision: sr.revision, confirm: true });
    const failed = await settled(strangerRequest);
    check("a refused send is failed, not sent", failed.status === "ready_for_delivery" && failed.delivery.state === "failed" && failed.delivery.attempts.length === 1);
    check("the encrypted file is kept for the retry", (await RecordReleaseFile.countDocuments({ request: strangerRequest })) === 1);
    const stored = await RecordReleaseFile.findOne({ request: strangerRequest }).lean();
    check("the stored file is not plain PDF", !Buffer.from(stored.ciphertext.buffer).toString("latin1").includes("%PDF"));
    brevo.respondWith({ throwTimeout: true });
    await call("POST", `/record-requests/review/${strangerRequest}/retry-delivery`, midwife, { revision: failed.revision });
    const uncertain = await RecordRequest.findById(strangerRequest).lean();
    check("a timeout is uncertain, not sent", uncertain.delivery.state === "uncertain" && uncertain.status === "ready_for_delivery");
    brevo.respondWith(null);
    check("retrying an uncertain send needs confirmation (409)", (await call("POST", `/record-requests/review/${strangerRequest}/retry-delivery`, midwife, { revision: uncertain.revision })).status === 409);
    const confirmed = await call("POST", `/record-requests/review/${strangerRequest}/retry-delivery`, midwife, { revision: uncertain.revision, acknowledgeUncertain: true });
    check("with confirmation it sends", confirmed.body.request?.status === "sent");
    const strangerDone = await RecordRequest.findById(strangerRequest).lean();
    check("attempts record failed, uncertain, sent", strangerDone.delivery.attempts.map((x) => x.outcome).join() === "failed,uncertain,sent");
    const [r1, r2] = await Promise.all([1, 2].map(() => call("POST", `/record-requests/review/${strangerRequest}/retry-delivery`, midwife, { revision: strangerDone.revision })));
    check("simultaneous retries after success send nothing more", r1.status === 409 && r2.status === 409 && brevo.sends.filter((s) => s.to === stranger.email && s.attachments).length === 1);

    console.log("\nTest mode is never reported as sent");
    process.env.EMAIL_PROVIDER = "mock";
    const mockReq = (await submit(residentToken, { confirmEmail: resident.email })).body.request.id;
    const mr = (await call("POST", `/record-requests/review/${mockReq}/start`, doctor)).body.request;
    await call("POST", `/record-requests/review/${mockReq}/approve`, doctor, { revision: mr.revision, confirm: true });
    const mocked = await settled(mockReq);
    check("mock email mode fails with EMAIL_TEST_MODE", mocked.delivery.failureCode === "EMAIL_TEST_MODE" && mocked.status === "approved");
    process.env.EMAIL_PROVIDER = "brevo";

    console.log("\nRevoking and cancelling stop release");
    const revoked = await call("POST", `/record-requests/review/${mockReq}/revoke`, midwife, { revision: mocked.revision, note: "TEST approved by mistake" });
    check("approval can be revoked with a note", revoked.status === 200 && revoked.body.request.status === "under_review");
    const afterRevoke = (await call("GET", `/record-requests/mine/${mockReq}`, residentToken)).body.request;
    check("the resident does not see the internal revocation note", !JSON.stringify(afterRevoke).includes("TEST approved by mistake"));
    check("retry after revocation is refused (409)", (await call("POST", `/record-requests/review/${mockReq}/retry-delivery`, doctor, { revision: revoked.body.request.revision })).status === 409);
    await RecordRequest.updateOne({ _id: mockReq }, { $set: { "delivery.state": "sending" } });
    check("cancelling while an email is going out is refused (409)", (await call("POST", `/record-requests/mine/${mockReq}/cancel`, residentToken)).status === 409);
    await RecordRequest.updateOne({ _id: mockReq }, { $set: { "delivery.state": "none" } });
    const cancelled = await call("POST", `/record-requests/mine/${mockReq}/cancel`, residentToken);
    check("the resident cancels it", cancelled.status === 200 && cancelled.body.request.status === "cancelled");
    check("a cancelled request cannot be approved (409)", (await call("POST", `/record-requests/review/${mockReq}/approve`, doctor, { revision: cancelled.body.request.revision, confirm: true })).status === 409);

    console.log("\nDenial never delivers");
    const denyReq = (await submit(residentToken, { confirmEmail: resident.email })).body.request.id;
    const dr = (await call("POST", `/record-requests/review/${denyReq}/start`, doctor)).body.request;
    check("denial needs a reason (400)", (await call("POST", `/record-requests/review/${denyReq}/deny`, doctor, { revision: dr.revision, confirm: true })).status === 400);
    const denied = await call("POST", `/record-requests/review/${denyReq}/deny`, doctor, { revision: dr.revision, confirm: true, note: "TEST records belong to another facility" });
    check("the doctor denies it", denied.status === 200 && denied.body.request.status === "denied");
    check("delivery of a denied request is refused (409)", (await call("POST", `/record-requests/review/${denyReq}/retry-delivery`, doctor, { revision: denied.body.request.revision })).status === 409);
    check("nothing was prepared for it", (await RecordReleaseFile.countDocuments({ request: denyReq })) === 0);
    const deniedView = (await call("GET", `/record-requests/mine/${denyReq}`, residentToken)).body.request;
    check("the resident sees the reason", deniedView.messages.some((m) => m.kind === "denial" && m.body.includes("another facility")));

    console.log("\nExpiry");
    const expReq = (await submit(residentToken, { confirmEmail: resident.email })).body.request.id;
    const er = (await call("POST", `/record-requests/review/${expReq}/start`, doctor)).body.request;
    delete process.env.RECORD_EMAIL_ATTACHMENTS;
    await call("POST", `/record-requests/review/${expReq}/approve`, doctor, { revision: er.revision, confirm: true });
    await settled(expReq);
    await RecordRequest.updateOne({ _id: expReq }, { $set: { approvedAt: new Date(Date.now() - 8 * DAY_MS) } });
    const expired = (await call("GET", `/record-requests/mine/${expReq}`, residentToken)).body.request;
    check("an approval not delivered in time expires", expired.status === "expired");
    check("an expired request cannot be sent (409)", (await call("POST", `/record-requests/review/${expReq}/retry-delivery`, doctor, { revision: 99 })).status === 409);

    console.log("\nAudit trail");
    const logs = await SystemLog.find({ resource: "RecordRequest" }).lean();
    const actions = new Set(logs.map((log) => log.action));
    for (const action of ["RECORD_REQUEST_SUBMITTED", "RECORD_REQUEST_REVIEW_STARTED", "RECORD_REQUEST_INFO_REQUESTED", "RECORD_REQUEST_APPROVED", "RECORD_REQUEST_DENIED", "RECORD_REQUEST_DELIVERED", "RECORD_REQUEST_DELIVERY_FAILED", "RECORD_REQUEST_APPROVAL_REVOKED", "RECORD_REQUEST_CANCELLED", "RECORD_REQUEST_VIEWED", "RECORD_REQUEST_EXPIRED"]) {
      check(`${action} is logged`, actions.has(action));
    }
    check("logs never hold purpose, messages, diagnoses or addresses", !/TEST purpose|TEST which clinic|TEST diagnosis|maslogcare\.test|another facility/.test(JSON.stringify(logs)));
    const trail = (await RecordRequest.findById(id).lean()).events.map((event) => event.type);
    check("the request keeps its own event trail", trail[0] === "submitted" && trail.includes("info_requested") && trail.includes("resubmitted"));
  } catch (error) {
    check("test run finished without throwing", false, error.stack);
  } finally {
    brevo.restore();
    await finish(harness, tally);
  }
})();
