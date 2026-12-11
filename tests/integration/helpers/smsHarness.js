"use strict";

// Shared by the SMS suites. Call configureSmsEnv() before the app harness loads .env (which
// never overrides a variable already set). The provider is a local stub: no request leaves
// the process, and every key, number and name is invented.
const configureSmsEnv = () =>
  Object.assign(process.env, {
    SMS_MODE: "live",
    SMS_PROVIDER: "semaphore",
    SMS_API_KEY: "test-key",
    SMS_SENDER_NAME: "MASLOGCARE",
    SMS_API_URL: "https://sms.example.test/api/v4",
    BREVO_API_KEY: "",
    BREVO_SENDER_EMAIL: "",
  });

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const createSmsProvider = () => {
  const provider = { behavior: "ok", calls: [], nextId: 5000 };
  const reply = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
  provider.fetch = async (url, init) => {
    provider.calls.push({ url, method: init.method, form: init.body ? new URLSearchParams(init.body) : null });
    if (provider.behavior === "down") throw new TypeError("fetch failed");
    if (init.method === "GET") return reply(200, [{ message_id: url.split("/").pop().split("?")[0], status: "Sent" }]);
    provider.nextId += 1;
    return reply(200, [{ message_id: provider.nextId, status: "Queued" }]);
  };
  provider.sends = () => provider.calls.filter((call) => call.method === "POST").length;
  return provider;
};

/** 10:00 AM in Manila, two weeks before the run: rows stamped with the real clock lie after it. */
const pastAnchor = (hour = 10) => {
  const day = new Date(Date.now() - 14 * DAY).toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
  return { day, at: (h = hour, minute = 0) => new Date(`${day}T${String(h).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00+08:00`) };
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits for a write the app makes after it answers (auto-confirm notices are fire-and-forget). */
const eventually = async (probe, timeoutMs = 3000) => {
  for (let waited = 0; waited < timeoutMs; waited += 25) {
    const value = await probe();
    if (value) return value;
    await pause(25);
  }
  return probe();
};

module.exports = { configureSmsEnv, createSmsProvider, pastAnchor, eventually, HOUR, DAY };
