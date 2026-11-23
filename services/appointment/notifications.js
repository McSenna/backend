"use strict";

const Notification = require("../../models/Notification");
const logger = require("../../utils/logger");

const LOCALE = "en-PH";

const MAX_BODY_LENGTH = 1000;

function formatAppointmentDetails(slotStart, workerLabel, locationLabel) {
  const date = new Date(slotStart);
  return {
    date: date.toLocaleDateString(LOCALE, {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
    }),
    time: date.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" }),
    worker: workerLabel || "Medical mission team",
    location: locationLabel || "Barangay health mission site",
  };
}

function formatConsultationTypeLabel(key) {
  return String(key || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatSlotStartForNotification(slotStart) {
  if (!slotStart) return "";
  const date = new Date(slotStart);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(LOCALE, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function truncateNotificationBody(text, maxLength = MAX_BODY_LENGTH) {
  const value = String(text ?? "");
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 3))}...`;
}

/**
 * One confirmation per placement: a retry, a repeated job run or a second
 * writer of the same placement collapses onto it, while a visit placed again
 * later (a new assignedAt) is a new event and is told again.
 */
function confirmedNoticeKey(appointment) {
  const placedAt = new Date(appointment.assignedAt ?? appointment.slotStart).getTime();
  return `appointment-confirmed:${appointment._id}:${placedAt}`;
}

const DUPLICATE_KEY = 11000;

async function createNotifications(docs, context) {
  const results = await Promise.allSettled(docs.map((doc) => Notification.create(doc)));
  for (const { status, reason } of results) {
    // A duplicate key means this notice was already written, which is the goal.
    if (status === "rejected" && reason?.code !== DUPLICATE_KEY) {
      logger.warn("Notification delivery failed", {
        route: context,
        errorName: reason?.name,
        errorMessage: reason?.message,
      });
    }
  }
}

module.exports = {
  formatAppointmentDetails,
  formatConsultationTypeLabel,
  formatSlotStartForNotification,
  truncateNotificationBody,
  confirmedNoticeKey,
  createNotifications,
};
