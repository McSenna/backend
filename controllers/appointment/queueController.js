"use strict";

const asyncHandler = require("../../utils/asyncHandler");
const {
  resolveQueueScope,
  applyCategoryFilter,
  withQueueRole,
} = require("../../services/queueScope");
const {
  loadPendingQueue,
  loadAppointments,
  loadUpcomingAppointments,
} = require("../../services/appointment/queueService");
const {
  loadQueueOverview,
  loadCategoryAnalytics,
} = require("../../services/appointment/analyticsService");
const { loadImmunizationBookingSummary } = require("../../services/immunization/bookingOutcome");
const { monthSchedule } = require("../../services/schedule/month");

const resolveVisibleKeys = (req) => {
  const { scopeRole, categoryKeys } = resolveQueueScope(req);
  return { scopeRole, visibleKeys: applyCategoryFilter(categoryKeys, req.query?.categoryKey) };
};

exports.getPendingAppointments = asyncHandler(async (req, res) => {
  const { scopeRole, visibleKeys } = resolveVisibleKeys(req);
  const pending = await loadPendingQueue(visibleKeys);

  return res.json({
    success: true,
    message: "Pending queue loaded successfully.",
    queueRole: scopeRole,
    appointments: pending.map(withQueueRole),
  });
});

exports.listAppointments = asyncHandler(async (req, res) => {
  const { scopeRole, visibleKeys } = resolveVisibleKeys(req);
  const { status, missionScheduleId, view } = req.query;

  const list = view === "upcoming"
    ? await loadUpcomingAppointments(visibleKeys)
    : await loadAppointments({ visibleKeys, status, missionScheduleId });

  return res.json({
    success: true,
    message: "Appointments loaded successfully.",
    queueRole: scopeRole,
    appointments: list.map(withQueueRole),
  });
});

exports.getQueueOverview = asyncHandler(async (req, res) => {
  const { scopeRole, visibleKeys } = resolveVisibleKeys(req);
  const [{ stats, statusCounts, schedule, breakdown }, immunizationBooking] = await Promise.all([
    loadQueueOverview(visibleKeys),
    loadImmunizationBookingSummary(visibleKeys),
  ]);

  return res.json({
    success: true,
    message: "Overview loaded successfully.",
    queueRole: scopeRole,
    stats,
    statusCounts,
    schedule: schedule.map(withQueueRole),
    breakdown,
    immunizationBooking,
  });
});

exports.getAnalyticsByCategory = asyncHandler(async (req, res) => {
  const { visibleKeys } = resolveVisibleKeys(req);
  const analytics = await loadCategoryAnalytics({
    visibleKeys,
    missionScheduleId: req.query.missionScheduleId,
  });

  return res.json({
    success: true,
    message: "Analytics loaded successfully.",
    analytics,
  });
});

exports.getMonthSchedule = asyncHandler(async (req, res) => {
  const { visibleKeys } = resolveVisibleKeys(req);
  const schedule = await monthSchedule({ month: req.query.month, categoryKeys: visibleKeys });
  return res.json({ success: true, message: "Schedule loaded successfully.", ...schedule });
});
