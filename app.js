"use strict";

const express = require("express");
const cors = require("cors");

const { buildCorsOptions } = require("./config/cors");
const { globalErrorHandler, notFoundHandler } = require("./middleware/errorHandler");
const { attachRequestPlatform } = require("./middleware/platformMiddleware");
const { rejectNullBytes } = require("./middleware/rejectNullBytes");
const { requestDiagnostics } = require("./middleware/requestDiagnostics");
const { databaseReady } = require("./middleware/databaseReady");
const { attachDeviceClaim } = require("./services/device/deviceRegistry");

const organizationRoutes = require("./routes/organizationRoutes");
const authRoutes = require("./routes/authRoutes");
const appointmentRoutes = require("./routes/appointmentRoutes");
const notificationRoutes = require("./routes/notificationRoutes");
const userRoutes = require("./routes/userRoutes");
const profileRoutes = require("./routes/profileRoutes");
const systemLogRoutes = require("./routes/systemLogRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const inventoryRoutes = require("./routes/inventoryRoutes");
const supportTicketRoutes = require("./routes/supportTicketRoutes");
const announcementRoutes = require("./routes/announcementRoutes");
const masterResidentRoutes = require("./routes/masterResidentRoutes");
const medicalRecordMasterlistRoutes = require("./routes/medicalRecordMasterlistRoutes");

function createApp() {
  const app = express();

  const trustProxy = String(process.env.TRUST_PROXY || "").trim();
  if (trustProxy) {
    app.set("trust proxy", /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);
  }

  app.use(requestDiagnostics);
  app.use(cors(buildCorsOptions()));

  const bodyLimit = process.env.REQUEST_BODY_LIMIT || "10mb";
  app.use(express.json({ limit: bodyLimit }));
  app.use(express.urlencoded({ limit: bodyLimit, extended: true }));
  // Express 5 leaves req.body undefined when nothing was parsed, and handlers read
  // fields from it directly, so a request with no JSON body used to answer 500.
  app.use((req, _res, next) => {
    req.body ??= {};
    next();
  });
  app.use(rejectNullBytes);

  app.use(attachRequestPlatform);

  app.get("/", (_req, res) => {
    res.status(200).json({ success: true, message: "MaslogCare API is running" });
  });

  // Liveness only: no database, no auth. Render's health check and the external
  // keep-alive scheduler call it; no-store makes every ping reach the service.
  app.get("/api/health", (_req, res) => {
    res.set("Cache-Control", "no-store");
    res.status(200).json({ success: true, message: "Service is running", data: {} });
  });

  app.use("/api", databaseReady);
  // After databaseReady: a full device report is stored as it arrives.
  app.use("/api", attachDeviceClaim);
  app.get("/api/ready", (_req, res) => res.json({ success: true }));

  app.use("/api", organizationRoutes);
  app.use("/api", authRoutes);
  app.use("/api", appointmentRoutes);
  app.use("/api", require("./routes/careEpisodeRoutes"));
  app.use("/api", require("./routes/holidayRoutes"));
  app.use("/api", notificationRoutes);
  app.use("/api", userRoutes);
  app.use("/api", require("./routes/providerRoutes"));
  app.use("/api", profileRoutes);
  app.use("/api", systemLogRoutes);
  app.use("/api", dashboardRoutes);
  app.use("/api", require("./routes/preConsultationRoutes"));
  app.use("/api", require("./routes/reportRoutes"));
  app.use("/api", inventoryRoutes);
  app.use("/api", supportTicketRoutes);
  app.use("/api", announcementRoutes);
  app.use("/api", masterResidentRoutes);
  app.use("/api", medicalRecordMasterlistRoutes);
  app.use("/api", require("./routes/clinicalOrderRoutes"));
  app.use("/api", require("./routes/recordRequestRoutes"));

  app.use("/api", require("./routes/immunizationRoutes"));
  app.use("/api", require("./routes/appointmentAutomationRoutes"));

  app.use("/api", require("./routes/residentWebAccessRoutes"));

  app.use(notFoundHandler);
  app.use(globalErrorHandler);

  return app;
}

module.exports = { createApp };
