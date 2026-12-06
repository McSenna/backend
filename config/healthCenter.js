"use strict";

// Where doses recorded in MaslogCare are given. Mirrored for display in
// maslogCare/src/config/healthCenter.ts; this server value is the authoritative one.
const IMMUNIZATION_LOCATION = "Maslog Healthcare Center";

// The place named in SMS. Mission schedules carry no location of their own.
const HEALTH_CENTER_NAME = IMMUNIZATION_LOCATION;

module.exports = { IMMUNIZATION_LOCATION, HEALTH_CENTER_NAME };
