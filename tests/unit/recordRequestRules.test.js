"use strict";

// Medical records requests, the parts with no database: which moves are allowed,
// how a failed send is classified, when an email counts as verified, what the
// resident view leaves out, and that the PDF writer produces a readable file.
// Every name and value is invented.

const assert = require("node:assert/strict");
const { canMove } = require("../../services/recordRequest/statusRules");
const { classifySendError } = require("../../services/recordRequest/deliveryOutcome");
const { isEmailVerified } = require("../../services/recordRequest/accountEmail");
const { forResident } = require("../../services/recordRequest/requestView");
const { buildRecordsPdf } = require("../../services/recordRequest/pdf/buildRecordsPdf");
const { STATUSES: S, TRANSITIONS, OPEN_STATUSES, attachmentsAllowed } = require("../../config/recordRequests");
const { VALID_ACTIONS } = require("../../models/systemLog/logVocabulary");
const { getModuleForAction } = require("../../services/systemLog/logClassification");

(async () => {
  // Approval only follows a review; nothing reaches Sent without being ready.
  assert.equal(canMove(S.SUBMITTED, S.APPROVED), false, "approval needs a review first");
  assert.equal(canMove(S.UNDER_REVIEW, S.APPROVED), true);
  assert.equal(canMove(S.APPROVED, S.SENT), false, "an approved request is prepared before it is sent");
  assert.equal(canMove(S.READY_FOR_DELIVERY, S.SENT), true);
  for (const from of [S.SUBMITTED, S.UNDER_REVIEW, S.MORE_INFO_NEEDED, S.DENIED, S.CANCELLED, S.EXPIRED]) {
    assert.equal(canMove(from, S.READY_FOR_DELIVERY), false, `${from} never becomes ready for delivery`);
    assert.equal(canMove(from, S.SENT), false, `${from} is never sent`);
  }
  assert.equal(canMove(S.MORE_INFO_NEEDED, S.APPROVED), false, "a question is answered before approval");
  assert.equal(canMove(S.APPROVED, S.UNDER_REVIEW), true, "an approval can be revoked");
  assert.equal(canMove(S.READY_FOR_DELIVERY, S.UNDER_REVIEW), true, "a prepared copy can be revoked");
  for (const closed of [S.SENT, S.DENIED, S.CANCELLED, S.EXPIRED]) {
    assert.deepEqual(TRANSITIONS[closed], [], `${closed} is final`);
    assert.equal(OPEN_STATUSES.includes(closed), false);
  }

  // Only an explicit "allowed" turns attachments on.
  for (const value of [undefined, "", "true", "yes", "on"]) {
    if (value === undefined) delete process.env.RECORD_EMAIL_ATTACHMENTS;
    else process.env.RECORD_EMAIL_ATTACHMENTS = value;
    assert.equal(attachmentsAllowed(), false, `"${value}" does not allow attachments`);
  }
  process.env.RECORD_EMAIL_ATTACHMENTS = "allowed";
  assert.equal(attachmentsAllowed(), true);
  delete process.env.RECORD_EMAIL_ATTACHMENTS;

  // A timeout may have been accepted; a refused connection was not.
  assert.deepEqual(classifySendError({ code: "EMAIL_NETWORK_ERROR", originalError: { name: "TimeoutError" } }), { outcome: "uncertain", code: "EMAIL_NETWORK_ERROR" });
  assert.deepEqual(classifySendError({ code: "EMAIL_NETWORK_ERROR", originalError: { cause: { code: "ECONNREFUSED" } } }), { outcome: "failed", code: "EMAIL_NETWORK_ERROR" });
  assert.deepEqual(classifySendError({ code: "EMAIL_RATE_LIMITED" }), { outcome: "failed", code: "EMAIL_RATE_LIMITED" });
  assert.deepEqual(classifySendError(new Error("boom")), { outcome: "failed", code: "EMAIL_UNKNOWN_ERROR" });

  // The proof counts only for the address it was made for.
  const at = new Date();
  assert.equal(isEmailVerified({ email: "a@maslogcare.test", emailVerifiedAt: at, emailVerifiedAddress: "a@maslogcare.test" }), true);
  assert.equal(isEmailVerified({ email: "A@Maslogcare.test", emailVerifiedAt: at, emailVerifiedAddress: "a@maslogcare.test" }), true);
  assert.equal(isEmailVerified({ email: "b@maslogcare.test", emailVerifiedAt: at, emailVerifiedAddress: "a@maslogcare.test" }), false, "an edited email loses the proof");
  assert.equal(isEmailVerified({ email: "a@maslogcare.test", emailVerifiedAt: null, emailVerifiedAddress: "a@maslogcare.test" }), false);
  assert.equal(isEmailVerified({ email: "a@maslogcare.test" }), false, "older accounts are unverified");

  // The resident view: no staff ids, revocation notes or delivery codes.
  const request = {
    _id: "64b7f0c2a1b2c3d4e5f60718",
    status: S.READY_FOR_DELIVERY,
    revision: 4,
    scope: { mode: "all", services: [] },
    purpose: "personal_copy",
    deliveryEmail: "a@maslogcare.test",
    decisions: [{ outcome: "approved", by: "staff-id-123", byRole: "doctor", at }],
    messages: [
      { kind: "info_request", author: "staff-id-123", authorRole: "doctor", body: "TEST which clinic?", at },
      { kind: "revocation", author: "staff-id-123", authorRole: "doctor", body: "TEST internal note", at },
    ],
    events: [{ type: "approved", to: S.APPROVED, at, actor: "staff-id-123", actorRole: "doctor" }],
    delivery: { state: "failed", failureCode: "EMAIL_AUTH_FAILED", attempts: [{ at, outcome: "failed", code: "EMAIL_AUTH_FAILED" }] },
  };
  const view = JSON.stringify(forResident(request));
  assert.ok(!view.includes("staff-id-123"), "no staff ids");
  assert.ok(!view.includes("TEST internal note"), "no revocation note");
  assert.ok(!view.includes("EMAIL_AUTH_FAILED"), "no delivery codes");
  assert.equal(forResident(request).delivery.state, "delayed");
  assert.equal(forResident({ ...request, status: S.APPROVED, delivery: { state: "failed", failureCode: "EMAIL_NOT_VERIFIED" } }).requiredAction, "verify_email");

  // The PDF writer: a real PDF, many pages when needed, staff notes left out.
  const records = Array.from({ length: 40 }, (_, index) => ({
    _id: `rec${index}`,
    serviceType: "bp_checking",
    completedAt: new Date(Date.UTC(2026, 0, 1 + index)),
    assessment: `TEST reading ${index} `.repeat(12),
    notes: "TEST care team note",
    serviceDetails: { systolic: 120, diastolic: 80 },
    itemsGiven: [],
  }));
  const pdf = buildRecordsPdf({
    resident: { fullname: "Test Resident Ñiño", dateOfBirth: new Date("1990-01-15") },
    request: { _id: request._id, scope: { mode: "range", from: "2026-01-01", to: "2026-02-28", services: ["bp_checking"] }, purpose: "personal_copy" },
    approval: { name: "Test Doctor", role: "doctor", at },
    records,
  });
  assert.equal(pdf.subarray(0, 8).toString("latin1"), "%PDF-1.4");
  assert.ok(pdf.subarray(-6).toString("latin1").includes("%%EOF"));
  const { PDFParse } = require("pdf-parse");
  const parser = new PDFParse({ data: new Uint8Array(pdf) });
  const text = (await parser.getText()).text;
  await parser.destroy();
  assert.ok(text.includes("Test Resident Ñiño"), "Latin-1 names survive");
  assert.ok(text.includes("120 mmHg"), "service details carry their units");
  assert.ok(text.includes("Page 2 of"), "long copies paginate");
  assert.ok(!text.includes("TEST care team note"), "the care team note is never released");

  // Every audit action is known and filed under patient records.
  for (const action of ["RECORD_REQUEST_SUBMITTED", "RECORD_REQUEST_APPROVED", "RECORD_REQUEST_DELIVERED", "RECORD_REQUEST_DELIVERY_UNCERTAIN"]) {
    assert.ok(VALID_ACTIONS.includes(action), `${action} is a known action`);
    assert.equal(getModuleForAction(action), "Patients");
  }

  console.log("recordRequestRules: all checks passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
