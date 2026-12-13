"use strict";

const MODES = Object.freeze(["off", "dry_run", "live"]);

const DEFAULT_API_URLS = Object.freeze({ semaphore: "https://api.semaphore.co/api/v4" });

const readMode = () => {
  const value = String(process.env.SMS_MODE || "off").trim().toLowerCase();
  return MODES.includes(value) ? value : "off";
};

const smsConfig = () => {
  const provider = String(process.env.SMS_PROVIDER || "semaphore").trim().toLowerCase();
  return {
    mode: readMode(),
    provider,
    apiKey: String(process.env.SMS_API_KEY || "").trim(),
    senderName: String(process.env.SMS_SENDER_NAME || "").trim(),
    apiUrl: String(process.env.SMS_API_URL || DEFAULT_API_URLS[provider] || "").trim().replace(/\/+$/, ""),
    sameDayReminder: String(process.env.SMS_SAME_DAY_REMINDER || "false").trim().toLowerCase() === "true",
    intervalMs: Math.max(5000, Number(process.env.SMS_WORKER_INTERVAL_MS) || 15000),
  };
};

module.exports = { smsConfig, SMS_MODES: MODES };
