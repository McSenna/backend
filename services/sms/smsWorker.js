"use strict";

const { randomUUID } = require("crypto");
const logger = require("../../utils/logger");
const { smsConfig } = require("../../config/sms");
const { resolveProvider } = require("./providers");
const { enqueueFromNotifications } = require("./smsOutbox");
const { planReminders } = require("./smsReminders");
const { claimNext, deliver, releaseAbandoned } = require("./smsSender");
const { refreshStatuses } = require("./smsStatusPoller");

// Semaphore allows 120 sends a minute; 20 per 15-second pass stays under it.
const MAX_SENDS_PER_CYCLE = 20;
const SEND_BUDGET_MS = 10000;

const providerFor = (mode, fetchImpl) => {
  if (mode !== "live") return { provider: null, providerError: null };
  try {
    return { provider: resolveProvider({ fetchImpl }), providerError: null };
  } catch (error) {
    return { provider: null, providerError: error };
  }
};

/**
 * One pass: turn new appointment notices and due reminders into queued texts, send
 * what is due, then check on texts the provider has not finished. Appointment saves
 * never wait on this; they only write the in-app notice.
 */
const runSmsCycle = async ({ now = new Date(), fetchImpl } = {}) => {
  const config = smsConfig();
  if (config.mode === "off") return;
  await enqueueFromNotifications(now);
  await planReminders(now, { sameDayReminder: config.sameDayReminder });
  await releaseAbandoned(now);
  const { provider, providerError } = providerFor(config.mode, fetchImpl);
  const started = Date.now();
  for (let sent = 0; sent < MAX_SENDS_PER_CYCLE && Date.now() - started < SEND_BUDGET_MS; sent += 1) {
    const job = await claimNext(now);
    if (!job) break;
    await deliver(job, { mode: config.mode, provider, providerError, now });
  }
  if (provider) await refreshStatuses(provider, now);
};

const startSmsWorker = () => {
  const config = smsConfig();
  if (config.mode === "off") {
    logger.info("SMS worker is off (SMS_MODE=off)");
    return () => {};
  }
  let stopped = false;
  let timer;
  const tick = async () => {
    try {
      await runSmsCycle();
    } catch (error) {
      logger.error("SMS worker cycle failed", { errorName: error?.name, errorMessage: error?.message });
    }
    if (!stopped) timer = setTimeout(tick, config.intervalMs).unref();
  };
  void tick();
  logger.info("SMS worker enabled", { mode: config.mode, provider: config.provider, workerId: randomUUID() });
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
};

module.exports = { runSmsCycle, startSmsWorker };
