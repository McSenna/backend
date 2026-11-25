"use strict";
require("dotenv").config();
const mongoose = require("mongoose");
const connectDB = require("../../config/db");

// Counts upcoming immunization visits the scheduler booked before 2026-11-25
// (Thursday visits booked ahead of their age date). Read only: it loads no
// models, so no index is built, and it prints counts and ids, never names.
// The age-based sync leaves these alone; see docs/immunization/FLOW_GUIDE.md.
(async () => {
  try {
    await connectDB();
    const appointments = mongoose.connection.db.collection("appointments");
    const now = new Date();
    const oldRule = {
      consultationType: "immunization",
      immunizationBabyId: { $ne: null },
      source: { $ne: "auto_immunization" },
      "statusHistory.note": "Assigned automatically from the baby vaccine schedule",
    };
    const upcoming = { ...oldRule, status: { $in: ["confirmed", "rescheduled"] }, slotStart: { $gte: now } };
    const rows = await appointments.find(upcoming, { projection: { _id: 1, immunizationBabyId: 1, slotStart: 1, status: 1 } }).toArray();
    console.log(JSON.stringify({
      oldRuleTotal: await appointments.countDocuments(oldRule),
      oldRuleUpcoming: rows.length,
      babiesAffected: new Set(rows.map((row) => String(row.immunizationBabyId))).size,
      ageBasedUpcoming: await appointments.countDocuments({ source: "auto_immunization", status: { $in: ["confirmed", "rescheduled"] }, slotStart: { $gte: now } }),
      upcoming: rows.map((row) => ({ id: String(row._id), slotStart: row.slotStart, status: row.status })),
    }, null, 2));
  } catch (error) {
    console.error("Old-rule immunization appointment report failed:", error.name);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
