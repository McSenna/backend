"use strict";

const mongoose = require("mongoose");
const Appointment = require("../../models/Appointment");
const { tagPendingAppointments, byPriorityThenCreated } = require("../triage/triagePriority");
const { BOOKED_STATUSES, queueFilter } = require("../queueScope");
const { todayBounds } = require("../../utils/dateWindow");
const { withQueueDetails } = require("../doctorQueue/queueStatus");

const RESIDENT_QUEUE_FIELDS = "fullname email dateOfBirth gender phone";

const loadPendingQueue = async (visibleKeys) => {
  const pending = await Appointment.find({ status: "pending", ...queueFilter(visibleKeys) })
    .populate("resident", RESIDENT_QUEUE_FIELDS)
    .lean();

  await tagPendingAppointments(pending);
  return withQueueDetails(pending.sort(byPriorityThenCreated));
};

// The staff list's row shape. Realtime publishes appointments through this same
// query (realtime/publishers/appointments.js), so pushed rows match listed rows.
const staffAppointmentQuery = (filter) =>
  Appointment.find(filter)
    .populate("resident", RESIDENT_QUEUE_FIELDS)
    // Ids only: the doctor app uses them to know whether its user may open the intake.
    .populate("missionSchedule", "date providers");

// Far above any real horizon (immunization books 8 weeks of 24 positions), so the list
// matches the overview's upcoming count while a runaway query still stays bounded.
const UPCOMING_LIMIT = 500;

// Booked visits after today, soonest first: the same rule as the overview's
// `stats.upcoming`, so the tab's count and its rows agree.
const loadUpcomingAppointments = (visibleKeys) =>
  staffAppointmentQuery({
    ...queueFilter(visibleKeys),
    status: { $in: BOOKED_STATUSES },
    slotStart: { $gte: todayBounds().end },
  })
    .sort({ slotStart: 1 })
    .limit(UPCOMING_LIMIT)
    .lean();

const loadAppointments = async ({ visibleKeys, status, missionScheduleId }) => {
  const filter = { ...queueFilter(visibleKeys) };
  if (status) filter.status = status;
  if (missionScheduleId && mongoose.isValidObjectId(missionScheduleId)) {
    filter.missionSchedule = missionScheduleId;
  }

  const rows = await staffAppointmentQuery(filter).sort({ createdAt: -1 }).lean();

  // Pending requests are listed in the order staff must schedule them, which is
  // the order assigning a slot enforces (rescheduled first, then age tier).
  if (status !== "pending") return rows;
  await tagPendingAppointments(rows);
  return withQueueDetails(rows.sort(byPriorityThenCreated));
};

module.exports = { loadPendingQueue, loadAppointments, loadUpcomingAppointments, staffAppointmentQuery };
