"use strict";

// The periodic sweep: books the next week once a follow-up's day has passed without a newer
// reading, retries failed or full weeks, and repairs anything a missed change event left.
// BP_FOLLOW_UP_DISABLED=true stops it and the instant sync on this server (an operations
// switch; the administrator's on/off lives in the settings).
const logger = require("../../utils/logger");
const { runBpFollowUpSweep } = require("./runner");
const { startBpFollowUpInstantSync } = require("./instantSync");

const DEFAULT_INTERVAL_MS = 15 * 60 * 1000;

const startBpFollowUpAutomation = ({ intervalMs = Number(process.env.BP_FOLLOW_UP_SWEEP_INTERVAL_MS || DEFAULT_INTERVAL_MS) } = {}) => {
  if (process.env.BP_FOLLOW_UP_DISABLED === "true") return () => {};
  if (!Number.isFinite(intervalMs) || intervalMs < 1000) throw new Error("Invalid BP follow-up sweep interval");
  let running = false;
  let lastSummary = "";
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const summary = await runBpFollowUpSweep();
      // Counts only, logged when they change, never a patient.
      const text = JSON.stringify(summary);
      if (text !== lastSummary && !summary.skipped) logger.info("BP follow-up sweep", summary);
      lastSummary = text;
    } catch (error) {
      logger.error("BP follow-up sweep failed", { errorName: error?.name });
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  timer.unref();
  const stopFeed = startBpFollowUpInstantSync();
  return () => {
    clearInterval(timer);
    return stopFeed();
  };
};

module.exports = { startBpFollowUpAutomation };
