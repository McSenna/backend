"use strict";

// Books visits for follow-up dates recorded before follow-ups became appointments.
// Dry run unless --apply is given. Applying notifies each resident it books.
require("dotenv").config();
process.env.TZ = process.env.APP_TIMEZONE || "Asia/Manila";

const mongoose = require("mongoose");
const connectDB = require("../../config/db");
const { backfillDoctorFollowUps } = require("../../services/followUp/backfill");

(async () => {
  try {
    await connectDB();
    const apply = process.argv.includes("--apply");
    const result = await backfillDoctorFollowUps({ apply });
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", ...result }));
  } catch (error) {
    console.error("Doctor follow-up migration failed", error.name);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
