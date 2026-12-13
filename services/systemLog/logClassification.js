"use strict";

const VALID_ACTIONS = new Set(require("../../models/SystemLog").VALID_ACTIONS || []);

const normalizeAction = (action) => {
  const value = typeof action === "string" ? action.trim().toUpperCase() : "";
  return VALID_ACTIONS.has(value) ? value : null;
};

const MODULE_RULES = [
  { test: /^RESIDENT_WEB_|^MANAGED_DEVICE_/, module: "User Management", logType: "User Management" },
  { test: /^LOGIN|^LOGOUT/, module: "Authentication", logType: "User Authentication" },
  {
    test: /^RESIDENT_WEB_LOGIN_BLOCKED$|^PLATFORM_ACCESS_DENIED$/,
    module: "Authentication",
    logType: "User Authentication",
  },
  { test: /^USER_/, module: "User Management", logType: "User Management" },
  { test: /^APPOINTMENT_/, module: "Appointments", logType: "Appointment Activity" },
  { test: /^SMS_/, module: "Notifications", logType: "SMS Notifications" },
  { test: /^RECORD_/, module: "Patients", logType: "Patient Records" },
  { test: /^MEDICAL_RECORD_/, module: "Patients", logType: "Patient Records" },
  { test: /^PRESCRIPTION_|^LAB_(REQUEST|RESULT)_/, module: "Patients", logType: "Patient Records" },
  { test: /^ACCOUNT_MASTER_/, module: "Master List", logType: "Master List Management" },
  { test: /^SCHEDULE_/, module: "Scheduling", logType: "Schedule Management" },
  { test: /^IMMUNIZATION_(DAY|SETTINGS)_|^VACCINE_SCHEDULE_/, module: "Scheduling", logType: "Schedule Management" },
  { test: /^BP_FOLLOW_UP_/, module: "Scheduling", logType: "Schedule Management" },
  { test: /^BOOKING_/, module: "Scheduling", logType: "Schedule Management" },
  { test: /^INVENTORY_/, module: "Inventory", logType: "Inventory Management" },
  { test: /^MASTER_RESIDENT/, module: "Master List", logType: "Master List Management" },
];

const ruleFor = (action) => MODULE_RULES.find((rule) => rule.test.test(String(action || "")));

const getModuleForAction = (action) => ruleFor(action)?.module ?? "System";

const getLogTypeForAction = (action) => ruleFor(action)?.logType ?? "System Event";

const WARNING_ACTIONS = new Set([
  "RESIDENT_WEB_LOGIN_BLOCKED",
  "PLATFORM_ACCESS_DENIED",
  "USER_DELETED",
  "USER_ROLE_CHANGED",
  "USER_STATUS_CHANGED",
  "USER_UNVERIFIED",
  "USER_REJECTED",
  "APPOINTMENT_REJECTED",
  "APPOINTMENT_CANCELLED",
  "SCHEDULE_DELETED",
  "ANNOUNCEMENT_DELETED",
  "INVENTORY_ITEM_DEACTIVATED",
  "INVENTORY_ADJUSTED",
  "INVENTORY_EXPIRED_RECORDED",
  "INVENTORY_REVERSED",
  "MASTER_RESIDENT_DEACTIVATED",
  "MASTER_RESIDENT_DELETED",
  "MEDICAL_RECORD_DUPLICATE_CONFIRMED",
  "MEDICAL_RECORD_DELETED",
  "PRESCRIPTION_DISCONTINUED",
  "PRESCRIPTION_DRAFT_DISCARDED",
  "LAB_REQUEST_CANCELLED",
  "ACCOUNT_MASTER_UNLINKED",
  "SMS_RETRY_SCHEDULED",
  "SMS_SKIPPED",
  "BP_FOLLOW_UP_ACCESS_DENIED",
  "BP_FOLLOW_UP_CANCELLED",
  "BP_FOLLOW_UP_FAILED",
  "RECORD_REQUEST_DENIED",
  "RECORD_REQUEST_APPROVAL_REVOKED",
  "RECORD_REQUEST_DELIVERY_UNCERTAIN",
]);

const SUCCESS_ACTIONS = new Set([
  "USER_CREATED",
  "USER_VERIFIED",
  "USER_APPROVED",
  "RESIDENT_REGISTRATION_SUBMITTED",
  "APPOINTMENT_APPROVED",
  "APPOINTMENT_CREATED",
  "APPOINTMENT_COMPLETED",
  "APPOINTMENT_FOLLOW_UP_CREATED",
  "RECORD_CREATED",
  "SCHEDULE_CREATED",
  "INVENTORY_ITEM_CREATED",
  "INVENTORY_STOCK_IN",
  "INVENTORY_STOCK_OUT",
  "INVENTORY_RETURN_RECORDED",
  "ANNOUNCEMENT_CREATED",
  "PASSWORD_CHANGED",
  "MASTER_RESIDENT_CREATED",
  "MASTER_RESIDENTS_IMPORTED",
  "MEDICAL_RECORD_CREATED",
  "PRESCRIPTION_ISSUED",
  "LAB_REQUEST_CREATED",
  "LAB_RESULT_REVIEWED",
  "ACCOUNT_MASTER_LINKED",
  "SMS_SENT",
  "SMS_DELIVERED",
  "RECORD_REQUEST_APPROVED",
  "RECORD_REQUEST_DELIVERED",
]);

const deriveSeverity = (action, success) => {
  if (success === false) return "error";
  const normalized = String(action || "").toUpperCase();
  if (/FAILED/.test(normalized)) return "error";
  if (WARNING_ACTIONS.has(normalized)) return "warning";
  if (SUCCESS_ACTIONS.has(normalized)) return "success";
  return "info";
};

module.exports = {
  normalizeAction,
  MODULE_RULES,
  getModuleForAction,
  getLogTypeForAction,
  deriveSeverity,
};
