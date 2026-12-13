"use strict";

const mongoose = require("mongoose");

// The last queue number handed out for one day and service line ("2027-01-08:doctor").
// Numbers only go up, so a cancelled visit's number is never given to someone else.
const QueueCounterSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  last: { type: Number, required: true, default: 0 },
});

module.exports = mongoose.model("QueueCounter", QueueCounterSchema, "queue_counters");
