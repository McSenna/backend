"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const { HTTP_STATUS } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { loadHistoryExport, loadHistoryPage } = require("../../services/report/appointmentHistory");
const { readHistoryQuery } = require("../../services/report/historyQuery");
const { loadPatientSummaryPage } = require("../../services/report/patientSummary");

// Rows name patients and the services they came for (RA 10173): never keep a copy in a shared browser's cache.
const noStore = (res) => res.set("Cache-Control", "no-store");

const getAppointmentHistory = asyncHandler(async (req, res) => {
  const history = await loadHistoryPage(readHistoryQuery(req.query));
  noStore(res);
  return res.status(HTTP_STATUS.OK).json({ success: true, ...history });
});

/** Completed visits per patient, each with its own findings and remarks. Same filters and paging as the history. */
const getPatientSummary = asyncHandler(async (req, res) => {
  const summary = await loadPatientSummaryPage(readHistoryQuery(req.query));
  noStore(res);
  return res.status(HTTP_STATUS.OK).json({ success: true, ...summary });
});

/**
 * Every row the filters match, for the PDF the admin's device builds. The
 * export is logged here because the file itself never reaches the server.
 */
const exportAppointmentHistory = asyncHandler(async (req, res) => {
  const { from, to, category } = readHistoryQuery(req.query);
  const report = await loadHistoryExport({ from, to, category });
  const rows = report.days.reduce((sum, day) => sum + day.appointments.length, 0);

  await createSystemLog({
    req,
    action: "APPOINTMENT_HISTORY_EXPORTED",
    role: req.user.role,
    description: "Admin exported the appointment history report",
    resource: "Appointment",
    // The filters are dates and a service key, never a person.
    metadata: { rows, days: report.days.length, truncated: report.truncated, from, to, category },
  });

  noStore(res);
  return res.status(HTTP_STATUS.OK).json({
    success: true,
    filters: { from, to, category },
    generatedAt: new Date().toISOString(),
    ...report,
  });
});

module.exports = { getAppointmentHistory, exportAppointmentHistory, getPatientSummary };
