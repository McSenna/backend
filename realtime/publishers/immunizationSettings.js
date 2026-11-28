"use strict";

const Settings = require("../../models/ImmunizationSettings");
const Schedule = require("../../models/VaccineSchedule");
const { broadcast, resync } = require("../broadcast");
const { adminRoom, roleRoom } = require("../rooms");
const { splitChanges } = require("./shared");

// GET /immunization/settings is open to every signed-in role, which all show the day in
// their copy. The payload is the day only; admins reload their fuller view on any event.
const EVERY_ROLE = ["admin", "doctor", "midwife", "bhw", "resident"].map(roleRoom);

// Only what the screens show. A write that touches nothing else (an updatedAt bump) must not
// make every open page reload, or a page whose read writes would reload itself forever.
const DAY_FIELDS = ["weekday"];
const SCHEDULE_FIELDS = ["slots", "vaccines", "activationStatus", "effectiveOn", "revision"];

const shown = (changes, fields) => {
  const { liveIds, changed } = splitChanges(changes);
  return liveIds.some((id) => changes.find((change) => change.id === id)?.action === "created" || changed(id, fields));
};

const publishDay = async (changes) => {
  if (!shown(changes, DAY_FIELDS)) return;
  const saved = await Settings.findById("immunization").lean();
  if (!saved) return;
  broadcast("immunizationSettings", "updated", { weekday: saved.weekday, revision: saved.revision, updatedAt: saved.updatedAt }, EVERY_ROLE);
};

// A schedule edit only changes the admin screen; the record views reload on their own.
const publishSchedule = async (changes) => {
  if (shown(changes, SCHEDULE_FIELDS)) resync("immunizationSettings", [adminRoom()]);
};

module.exports = [
  { name: "immunizationSettings", model: Settings, publish: publishDay },
  { name: "vaccineSchedules", model: Schedule, publish: publishSchedule },
];
