"use strict";

const PreConsultation = require("../../models/PreConsultation");
const { resync } = require("../broadcast");
const { roleRoom } = require("../rooms");
const healthSummary = require("./healthSummary");

// One stream for the collection, two views of it. Doctors' review list reloads
// itself through its own guarded request; no answer, name or id travels.
const publish = async (changes) => {
  resync("preConsultation", [roleRoom("doctor")]);
  await healthSummary.publish(changes);
};

module.exports = { name: "preConsultations", model: PreConsultation, publish };
