"use strict";

const { SmsProviderError } = require("./providerError");

// Semaphore (semaphore.co). Its documentation lists no error bodies and no delivery
// callbacks, so failures are read from the HTTP status and body text, and the final
// status is fetched per message (GET /messages/{id}).
const REQUEST_TIMEOUT_MS = 15000;

const STATUS_MAP = Object.freeze({
  queued: "queued",
  pending: "queued",
  sent: "sent",
  failed: "failed",
  refunded: "undelivered",
});

const mapStatus = (value) => STATUS_MAP[String(value || "").trim().toLowerCase()] ?? "queued";

// Semaphore takes 09XXXXXXXXX or 639XXXXXXXXX; send the international form without "+".
const toSemaphoreNumber = (e164) => String(e164).replace(/^\+/, "");

const classifyBody = (text) => {
  const body = String(text || "").toLowerCase();
  if (/credit|balance|insufficient/.test(body)) return "insufficient_credits";
  if (/apikey|api key|unauthori[sz]ed/.test(body)) return "invalid_credentials";
  if (/sendername|sender name/.test(body)) return "invalid_sender";
  if (/number/.test(body)) return "invalid_number";
  return "rejected";
};

const failureFor = (status, text) => {
  if (status === 429) return new SmsProviderError("rate_limited", "Semaphore rate limit", { retryable: true });
  if (status >= 500) return new SmsProviderError("provider_unavailable", `Semaphore HTTP ${status}`, { retryable: true });
  if (status === 401 || status === 403) return new SmsProviderError("invalid_credentials", `Semaphore HTTP ${status}`);
  const code = classifyBody(text);
  return new SmsProviderError(code, `Semaphore refused the request (${code})`);
};

const request = async (fetchImpl, url, init) => {
  let response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
    throw new SmsProviderError(timedOut ? "timeout" : "network_error", error?.message || "request failed", { retryable: true });
  }
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  // A refusal can arrive with HTTP 200 and an object of field errors instead of the message array.
  const entry = Array.isArray(body) ? body[0] : null;
  if (!response.ok || !entry || entry.message_id == null) throw failureFor(response.ok ? 400 : response.status, text);
  return entry;
};

const createSemaphoreProvider = ({ apiKey, senderName, apiUrl, fetchImpl = fetch }) => ({
  name: "semaphore",

  async send({ phone, message }) {
    const form = new URLSearchParams({ apikey: apiKey, number: toSemaphoreNumber(phone), message });
    if (senderName) form.set("sendername", senderName);
    const entry = await request(fetchImpl, `${apiUrl}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: form.toString(),
    });
    return { providerMessageId: String(entry.message_id), status: mapStatus(entry.status) };
  },

  async fetchStatus(providerMessageId) {
    const query = new URLSearchParams({ apikey: apiKey });
    const entry = await request(fetchImpl, `${apiUrl}/messages/${encodeURIComponent(providerMessageId)}?${query}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    return { status: mapStatus(entry.status) };
  },
});

module.exports = { createSemaphoreProvider, mapStatus, classifyBody };
