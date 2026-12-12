"use strict";

require("dotenv").config();

const http = require("http");

process.env.TZ = process.env.APP_TIMEZONE || "Asia/Manila";

const { createApp } = require("./app");
const { validateEnv } = require("./config/env");
const connectDB = require("./config/db");
const logger = require("./utils/logger");
const { seedAdmin } = require("./services/seedAdmin");
const { verifyTransport } = require("./services/mailer");
const { migrateMedicalRecordSources } = require("./services/medicalRecord/sourceMigration");
const { initializeResidentIdentity } = require("./services/masterList/residentIdentityStartup");
const { startRealtime, stopRealtime } = require("./realtime");

const { startImmunizationReminderScheduler } = require("./services/immunization/reminderWorker");
let stopImmunizationReminders = () => {};
let recordRequestWorker = null;
let stopImmunizationInstantSync = () => {};
let stopPushWorker = () => {};
let stopSmsWorker = () => {};
let stopDeviceRetention = () => {};
let stopNationalHolidaySync = () => {};
let stopBpFollowUp = () => {};

const PORT = process.env.PORT || 3000;

async function bootstrap() {
  validateEnv();
  await connectDB();
  await initializeResidentIdentity();
  await migrateMedicalRecordSources();
  await require("./services/immunization/initialize").initializeImmunization();
  await require("./services/bpFollowUp/initialize").initializeBpFollowUp();
  await require("./models/CareEpisode").createIndexes();
  await require("./services/residentWebAccess").initializeResidentWebAccess();
  await require("./services/residentWebAccess").reportDesignatedAdmin();
  await Promise.all([require("./models/PushDevice").createIndexes(), require("./models/PushDelivery").createIndexes()]);
  // Notification indexes (including the SMS outbox one) are built by initializeImmunization above.
  await require("./models/SmsMessage").createIndexes();
  // The expiry index is what deletes import previews (personal data) after 30 minutes.
  await require("./models/MasterImportPreview").createIndexes();
  // One open request per resident, the retry key, and the expiry indexes that
  // delete prepared PDFs and email codes are what keep records requests safe.
  await require("./models/RecordRequest").createIndexes();
  await require("./models/RecordReleaseFile").createIndexes();
  await require("./models/AccountEmailCode").createIndexes();
  await seedAdmin();
  verifyTransport();
}

function attachShutdownHandlers(server) {
  const shutdown = (signal) => {
    logger.info(`Received ${signal}; shutting down`);
    // Open sockets would keep server.close() waiting until the timeout below.
    stopImmunizationReminders();
    void stopImmunizationInstantSync();
    stopPushWorker();
    stopSmsWorker();
    if (recordRequestWorker) clearInterval(recordRequestWorker);
    stopDeviceRetention();
    stopNationalHolidaySync();
    void stopBpFollowUp();
    void stopRealtime();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));

  process.on("unhandledRejection", (reason) => {
    logger.error("Unhandled promise rejection", {
      errorName: reason?.name,
      errorMessage: reason?.message,
    });
  });

  process.on("uncaughtException", (error) => {
    logger.error("Uncaught exception — shutting down", {
      errorName: error?.name,
      errorMessage: error?.message,
    });
    server.close(() => process.exit(1));
    setTimeout(() => process.exit(1), 10000).unref();
  });
}

async function startServer() {
  try {
    await bootstrap();
  } catch (error) {
    logger.error("Failed to start server", { errorName: error?.name });
    process.exit(1);
  }

  // Socket.IO shares this server, so REST and realtime use one port and one TLS setup.
  const server = http.createServer(createApp());
  startRealtime(server);
  stopImmunizationReminders = startImmunizationReminderScheduler();
  // Appointments follow account links, registrations and schedule verification at once, not on the timer.
  stopImmunizationInstantSync = require("./services/immunization/instantSync").startImmunizationInstantSync();
  stopPushWorker = require("./services/notification/pushWorker").startPushWorker();
  // Texts appointment changes and reminders. Off unless SMS_MODE is set (see config/sms.js).
  stopSmsWorker = require("./services/sms/smsWorker").startSmsWorker();
  stopDeviceRetention = require("./services/device/deviceRetention").startDeviceRetentionScheduler();
  // Records request upkeep and pick-up of approved requests. Off unless RECORD_DELIVERY_WORKER=on.
  recordRequestWorker = require("./services/recordRequest/maintenance").startRecordRequestWorker();
  // Philippine national holidays from the public feed; staff add local ones and Eid by hand.
  stopNationalHolidaySync = require("./services/holiday/nationalHolidaySync").startNationalHolidaySync();
  // Weekly BP follow-ups: re-checked on every BP record, settings or account change, and swept on a timer.
  stopBpFollowUp = require("./services/automaticScheduling/worker").startAutomaticScheduling();
  server.listen(PORT, "0.0.0.0", () => {
    logger.info(`Server running on port ${PORT}`);
  });

  attachShutdownHandlers(server);
}

startServer();
