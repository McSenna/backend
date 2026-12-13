"use strict";

const { resync } = require("../broadcast");
const { adminRoom } = require("../rooms");
const { splitChanges } = require("./shared");

// The admin dashboard's health summary counts allergy answers, so admins hear "reload" and
// nothing else. No answer, detail or resident id travels; the card reads the totals through its
// REST call. ./preConsultations runs this from the collection's one change stream.
const publish = async (changes) => {
  const { liveIds, deletedIds, changed } = splitChanges(changes);
  const counted = (change) => change.action !== "updated" || changed(change.id, ["allergies"]);
  if (deletedIds.length > 0 || (liveIds.length > 0 && changes.some(counted))) resync("healthSummary", [adminRoom()]);
};

module.exports = { publish };
