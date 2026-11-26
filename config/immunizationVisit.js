"use strict";
// Settings for the midwife's "Complete immunization visit" screen (kape, 2026-11-26). The app
// reads them from POST /immunization/visits/context, so this file is the only place to edit.
// Every value is listed for clinical sign-off in maslogcare-immunization-visit/CLINICAL_RULES.md.

/**
 * Which inventory items hold each schedule vaccine, by item code (as shown on the Inventory page).
 * A vaccine with no item here shows "Out of stock" and cannot be given from the screen. The VX-
 * items are the ones scripts/addImmunizationVaccines.js creates (2026-11-26); add another code to a
 * list if the health center stocks a second item for the same vaccine. Not frozen: integration
 * tests point it at the items they create.
 */
const STOCK_ITEM_CODES = {
  bcg: ["VX-BCG"],
  hepb: ["VX-HEPB"],
  penta: ["VX-PENTA"],
  opv: ["VX-OPV"],
  ipv: ["VX-IPV"],
  pcv: ["VX-PCV"],
  mmr: ["VX-MMR"],
};

/** Injection sites offered per vaccine. Screen options, not clinical rules. One option shows as fixed text. */
const SITES = Object.freeze({
  bcg: ["Right upper arm"],
  hepb: ["Left thigh", "Right thigh"],
  penta: ["Left thigh", "Right thigh"],
  opv: ["By mouth"],
  ipv: ["Left thigh", "Right thigh"],
  pcv: ["Left thigh", "Right thigh"],
  mmr: ["Left upper arm", "Right upper arm"],
});

/** The short route codes for the schedule's route words. */
const ROUTE_CODES = Object.freeze({
  Intradermal: "ID",
  Intramuscular: "IM",
  Subcutaneous: "SC",
  "Oral (by mouth)": "Oral",
  Oral: "Oral",
});

/** Why a due dose was not given today. The app shows its own label for each key. */
const SKIP_REASONS = Object.freeze(["unwell", "parent_wait", "doctor_wait", "other"]);

/** Recorded by the app, never chosen: a due dose whose vaccine had no usable batch. */
const OUT_OF_STOCK_REASON = "out_of_stock";

/** Plausible values only, to catch typing mistakes. They never block a vaccination. */
const VITALS = Object.freeze({
  weightKg: Object.freeze({ min: 0.5, max: 30 }),
  temperatureC: Object.freeze({ min: 30, max: 43 }),
});

/** A batch expiring within this many days shows "Use this batch first." */
const EXPIRY_HINT_DAYS = 30;

const NOTES_MAX_LENGTH = 2000;

module.exports = { STOCK_ITEM_CODES, SITES, ROUTE_CODES, SKIP_REASONS, OUT_OF_STOCK_REASON, VITALS, EXPIRY_HINT_DAYS, NOTES_MAX_LENGTH };
