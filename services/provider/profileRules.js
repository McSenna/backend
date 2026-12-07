"use strict";

const {
  DISPLAY_TITLE_MAX,
  DISPLAY_TITLE_PATTERN,
  servicesForRole,
  specialtiesForRole,
} = require("../../config/providerProfile");
const { badRequest } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");

const PROFILE_FIELDS = ["displayTitle", "specialty", "services", "active"];

const invalid = (message, field) =>
  badRequest(message, ERROR_CODES.VALIDATION_ERROR, field ? { fieldErrors: { [field]: message } } : undefined);

const readTitle = (value) => {
  const title = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!title) return "";
  if (title.length > DISPLAY_TITLE_MAX) throw invalid(`Keep the title to ${DISPLAY_TITLE_MAX} characters, like "Dr." or "RM".`, "displayTitle");
  if (!DISPLAY_TITLE_PATTERN.test(title)) throw invalid('Use letters and periods only in the title, like "Dr.".', "displayTitle");
  return title;
};

const readSpecialty = (value, role) => {
  if (value === null || value === undefined || value === "") return null;
  if (!specialtiesForRole(role).includes(value)) throw invalid("Choose a specialty from the list.", "specialty");
  return value;
};

const readServices = (value, role) => {
  if (!Array.isArray(value)) throw invalid("Send the services as a list.", "services");
  const allowed = servicesForRole(role);
  const picked = [...new Set(value.map(String))];
  if (picked.length === 0) throw invalid("Choose at least one service this provider takes.", "services");
  if (picked.some((key) => !allowed.includes(key))) throw invalid("Choose only services this role runs.", "services");
  return allowed.filter((key) => picked.includes(key));
};

/**
 * The profile fields a request sets, checked against the account's role.
 * `partial` reads only the fields sent (an edit); otherwise missing fields get
 * the role's defaults (a new account).
 */
const readProfileInput = (body = {}, role, { partial = false } = {}) => {
  const unknown = Object.keys(body).filter((key) => !PROFILE_FIELDS.includes(key));
  if (unknown.length > 0) throw invalid("Only title, specialty, services and active can be set on a provider profile.");

  const out = {};
  if (!partial || "displayTitle" in body) out.displayTitle = readTitle(body.displayTitle);
  if (!partial || "specialty" in body) out.specialty = readSpecialty(body.specialty, role);
  if (!partial || "services" in body) out.services = "services" in body ? readServices(body.services, role) : servicesForRole(role);
  if ("active" in body) {
    if (typeof body.active !== "boolean") throw invalid("Active must be true or false.", "active");
    out.active = body.active;
  } else if (!partial) {
    out.active = true;
  }
  return out;
};

/**
 * The profile as it reads today. A role change keeps the stored profile, so a
 * service or specialty the new role does not run is left out here rather than
 * refused at the role change (that flow stays as it was).
 */
const effectiveProfile = (role, stored) => {
  const allowed = servicesForRole(role);
  const services = (stored?.services ?? allowed).filter((key) => allowed.includes(key));
  const specialty = stored?.specialty && specialtiesForRole(role).includes(stored.specialty) ? stored.specialty : null;
  return {
    displayTitle: stored?.displayTitle ?? "",
    specialty,
    services: services.length > 0 ? services : allowed,
    active: stored?.active ?? true,
    saved: Boolean(stored),
    updatedAt: stored?.updatedAt ?? null,
  };
};

/** "Dr. Ana Cruz", or the plain name when no title is set. */
const titledName = (fullname, displayTitle) => [displayTitle, fullname].filter(Boolean).join(" ").trim();

module.exports = { PROFILE_FIELDS, readProfileInput, effectiveProfile, titledName };
