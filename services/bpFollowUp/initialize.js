"use strict";

const Appointment = require("../../models/Appointment");
const Settings = require("../../models/BpFollowUpSettings");
const State = require("../../models/BpFollowUpState");

/** Builds the unique follow-up key index on appointments before anything can book. */
const initializeBpFollowUp = () => Promise.all([Appointment.createIndexes(), Settings.createIndexes(), State.createIndexes()]);

module.exports = { initializeBpFollowUp };
