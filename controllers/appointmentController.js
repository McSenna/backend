"use strict";

const { listServiceProviders } = require("./appointment/providerController");
const {
  createAppointment,
  getBookingOptions,
  getMyAppointments,
  getBookingWindow,
} = require("./appointment/bookingController");
const {
  getPendingAppointments,
  listAppointments,
  getQueueOverview,
  getAnalyticsByCategory,
  getMonthSchedule,
} = require("./appointment/queueController");
const {
  assignAppointment,
  reassignAppointment,
} = require("./appointment/schedulingController");
const { rejectAppointment } = require("./appointment/declineController");
const { suggestSlot } = require("./appointment/slotSuggestionController");
const {
  cancelAppointment,
  rescheduleAppointment,
  getRescheduleOptions,
} = require("./appointment/residentActionController");
const { checkInAppointment, setAppointmentPriority } = require("./appointment/checkInController");
const {
  STAFF_ROLES,
  SLOT_OCCUPYING_STATUSES,
  resolveQueueScope,
  applyCategoryFilter,
} = require("../services/queueScope");

module.exports = {
  listServiceProviders,
  createAppointment,
  getBookingOptions,
  getMyAppointments,
  getBookingWindow,
  getPendingAppointments,
  listAppointments,
  getQueueOverview,
  getAnalyticsByCategory,
  getMonthSchedule,
  assignAppointment,
  reassignAppointment,
  rejectAppointment,
  cancelAppointment,
  rescheduleAppointment,
  getRescheduleOptions,
  checkInAppointment,
  setAppointmentPriority,
  suggestSlot,
  STAFF_ROLES,
  SLOT_OCCUPYING_STATUSES,
  resolveQueueScope,
  applyCategoryFilter,
};
  