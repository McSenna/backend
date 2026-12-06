"use strict";

const assert = require("node:assert/strict");
const { buildSmsText } = require("../../services/sms/smsContent");
const { toE164PhMobile } = require("../../utils/validation/identityValidators");
const { maskPhone } = require("../../services/sms/smsAudit");
const { createSemaphoreProvider, mapStatus } = require("../../services/sms/providers/semaphore");

const GSM_SAFE = /^[\x20-\x7e]+$/;
const slot = new Date("2026-12-10T00:30:00Z"); // Thu, Dec 10, 2026, 8:30 AM in Manila
const earlier = new Date("2026-12-08T01:00:00Z");
const now = new Date("2026-12-09T02:00:00Z");

const texts = {
  approved: buildSmsText("appointment_approved", { slotStart: slot }),
  moved: buildSmsText("appointment_rescheduled", { slotStart: slot, previousSlotStart: earlier }),
  cancelled: buildSmsText("appointment_cancelled", { slotStart: slot }),
  declined: buildSmsText("appointment_cancelled", { slotStart: null }),
  reminder: buildSmsText("appointment_reminder", { slotStart: slot, now }),
  followUp: buildSmsText("follow_up_scheduled", { followUpDay: "2026-12-17" }),
  followUpReminder: buildSmsText("follow_up_reminder", { followUpDay: "2026-12-10", now }),
};

for (const [name, text] of Object.entries(texts)) {
  assert.match(text, GSM_SAFE, `${name} uses only GSM-safe ASCII`);
  assert.ok(text.length <= 160, `${name} fits one SMS part (${text.length} chars): ${text}`);
  assert.ok(text.startsWith("MaslogCare"), `${name} names the sender`);
}

assert.match(texts.approved, /Thu, Dec 10, 2026 at 8:30 AM at Maslog Healthcare Center/, "approval names Manila date, time and place");
assert.match(texts.moved, /from Dec 8, 9:00 AM to Thu, Dec 10, 2026 at 8:30 AM/, "reschedule names old and new schedule");
assert.match(texts.cancelled, /on Thu, Dec 10, 2026 at 8:30 AM has been cancelled/);
assert.match(texts.declined, /request was not approved/, "a declined request with no slot says so");
assert.match(texts.reminder, /appointment tomorrow, Thu, Dec 10/, "reminder says tomorrow in Manila terms");
assert.match(texts.followUp, /follow-up visit has been set for you on Thu, Dec 17, 2026/);
assert.match(texts.followUpReminder, /follow-up visit is tomorrow, Thu, Dec 10, 2026/);
assert.throws(() => buildSmsText("unknown_type", {}), /Unknown SMS type/);

assert.equal(toE164PhMobile("09171234567"), "+639171234567");
assert.equal(toE164PhMobile("+63 917 123 4567"), "+639171234567");
assert.equal(toE164PhMobile("639171234567"), "+639171234567");
assert.equal(toE164PhMobile("0917123456"), "", "a digit short is rejected");
assert.equal(toE164PhMobile("02 8123 4567"), "", "a landline is rejected");
assert.equal(toE164PhMobile(""), "");
assert.equal(maskPhone("+639171234567"), "+63 917 *** 4567");
assert.equal(maskPhone(""), null);

assert.equal(mapStatus("Pending"), "queued");
assert.equal(mapStatus("Sent"), "sent");
assert.equal(mapStatus("Failed"), "failed");
assert.equal(mapStatus("Refunded"), "undelivered");

const reply = (status, body) => async () => ({ ok: status < 400, status, text: async () => (typeof body === "string" ? body : JSON.stringify(body)) });
const providerWith = (fetchImpl) => createSemaphoreProvider({ apiKey: "k", senderName: "MASLOGCARE", apiUrl: "https://sms.example.test/api/v4", fetchImpl });

(async () => {
  let seen;
  const ok = providerWith(async (url, init) => {
    seen = { url, body: new URLSearchParams(init.body) };
    return reply(200, [{ message_id: 42, status: "Queued" }])();
  });
  assert.deepEqual(await ok.send({ phone: "+639171234567", message: "hi" }), { providerMessageId: "42", status: "queued" });
  assert.equal(seen.url, "https://sms.example.test/api/v4/messages");
  assert.equal(seen.body.get("number"), "639171234567", "Semaphore gets the number without +");
  assert.equal(seen.body.get("sendername"), "MASLOGCARE");

  const failure = async (fetchImpl) => providerWith(fetchImpl).send({ phone: "+639171234567", message: "hi" }).then(() => null, (error) => error);
  const cases = [
    [reply(401, { apikey: ["The selected apikey is invalid."] }), "invalid_credentials", false],
    [reply(200, { message: "Your current balance is insufficient." }), "insufficient_credits", false],
    [reply(422, { number: ["The number format is invalid."] }), "invalid_number", false],
    [reply(429, "Too Many Attempts."), "rate_limited", true],
    [reply(503, "<html>down</html>"), "provider_unavailable", true],
    [async () => { throw new TypeError("fetch failed"); }, "network_error", true],
    [async () => { throw Object.assign(new Error("timed out"), { name: "TimeoutError" }); }, "timeout", true],
  ];
  for (const [fetchImpl, code, retryable] of cases) {
    const error = await failure(fetchImpl);
    assert.equal(error?.code, code, `classified as ${code}`);
    assert.equal(error.retryable, retryable, `${code} retryable=${retryable}`);
  }
  console.log("smsContent: all checks passed");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
