"use strict";

const PreConsultation = require("../../models/PreConsultation");
const { resync } = require("../broadcast");
const { adminRoom } = require("../rooms");
const { splitChanges } = require("./shared");

// The admin dashboard's health summary counts allergy answers. A resident's form has no other
// realtime view, so a change here would reach nobody: admins hear "reload" and nothing else.
// No answer, detail or resident id travels; the card reads the totals through its REST call.
const publish = async (changes) => {
  const { liveIds, deletedIds, changed } = splitChanges(changes);
  const counted = (change) => change.action !== "updated" || changed(change.id, ["allergies"]);
  if (deletedIds.length > 0 || (liveIds.length > 0 && changes.some(counted))) resync("healthSummary", [adminRoom()]);
};

module.exports = { name: "healthSummary:preConsultations", model: PreConsultation, publish };
