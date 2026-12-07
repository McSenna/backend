"use strict";

const { getCategoryKeysForRole } = require("./consultationCategories");

/**
 * Provider profiles describe staff who see patients. They are labels on an
 * account, never a permission: the account's role (doctor, midwife, BHW) stays
 * the only thing the server checks, and admins have no provider profile.
 */
const PROVIDER_ROLES = Object.freeze(["doctor", "midwife", "bhw"]);

/** Roles an admin may give a new staff account. Residents register themselves. */
const STAFF_ROLES = Object.freeze(["admin", ...PROVIDER_ROLES]);

// Only doctors list a specialty; midwives and BHWs are named by their role.
const SPECIALTIES = Object.freeze({
  doctor: Object.freeze([
    "general_practice",
    "family_medicine",
    "internal_medicine",
    "pediatrics",
    "obstetrics_gynecology",
  ]),
  midwife: Object.freeze([]),
  bhw: Object.freeze([]),
});

const DISPLAY_TITLE_MAX = 20;
// Letters, spaces, periods and hyphens: "Dr.", "RM", "Nurse". No digits or symbols.
const DISPLAY_TITLE_PATTERN = /^[\p{L}][\p{L} .-]*$/u;

// Why a provider is away, as a category only (kape, 2026-12-07). No free text,
// so no health or personal detail is ever typed in.
const ABSENCE_REASONS = Object.freeze(["leave", "training", "other"]);
// Longer than a year is almost always a mistyped year.
const ABSENCE_MAX_DAYS = 366;

const isProviderRole = (role) => PROVIDER_ROLES.includes(role);

/** The services a provider of this role can be listed for: the ones that role runs today. */
const servicesForRole = (role) => (isProviderRole(role) ? getCategoryKeysForRole(role) : []);

const specialtiesForRole = (role) => SPECIALTIES[role] ?? [];

module.exports = {
  PROVIDER_ROLES,
  STAFF_ROLES,
  SPECIALTIES,
  DISPLAY_TITLE_MAX,
  DISPLAY_TITLE_PATTERN,
  ABSENCE_REASONS,
  ABSENCE_MAX_DAYS,
  isProviderRole,
  servicesForRole,
  specialtiesForRole,
};
