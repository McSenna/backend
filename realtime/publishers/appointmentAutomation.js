"use strict";

const Settings = require("../../models/BpFollowUpSettings");
const State = require("../../models/BpFollowUpState");
const { designatedAdminId } = require("../../config/residentWebAccessAdmin");
const { resync } = require("../broadcast");
const { userRoom } = require("../rooms");

// Only the designated administrator reads the appointment automation panel, so only that
// account's sockets hear about it, and only as "reload": no reading or classification travels.
const announce = () => {
  const adminId = designatedAdminId();
  if (adminId) resync("appointmentAutomation", [userRoom(adminId)]);
};

const SETTINGS_FIELDS = ["enabled", "thresholds", "lookbackDays", "revision"];
const shown = (changes, fields) =>
  changes.some((change) => change.action !== "updated" || change.updatedKeys.some((key) => fields.some((field) => key === field || key.startsWith(`${field}.`))));

module.exports = [
  { name: "appointmentAutomation:settings", model: Settings, publish: async (changes) => (shown(changes, SETTINGS_FIELDS) ? announce() : undefined) },
  { name: "appointmentAutomation:states", model: State, publish: async () => announce() },
];
