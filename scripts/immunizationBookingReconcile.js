"use strict";
// Checks, and on request catches up, the automatic immunization visits of babies already
// registered. A dry run unless --apply. Prints counts, plus baby ids and days with
// --details; never a name. See docs/immunization/DEPLOYMENT.md.
//
//   node scripts/immunizationBookingReconcile.js                     dry run, every baby
//   node scripts/immunizationBookingReconcile.js --assume-verified   preview what verifying the schedule would book
//   node scripts/immunizationBookingReconcile.js --baby <id> --details
//   node scripts/immunizationBookingReconcile.js --apply             book now (the 15-minute job does the same)
require("dotenv").config();
// Manila calendar days, as the server runs (server.js).
process.env.TZ = process.env.APP_TIMEZONE || "Asia/Manila";
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const { reconcileImmunizationBookings } = require("../services/immunization/bookingReconcile");

const USAGE = "Usage: node scripts/immunizationBookingReconcile.js [--apply | --assume-verified] [--baby <id>]... [--details]";

const parse = (args) => {
  const options = { apply: false, assumeVerified: false, babyIds: null, details: false };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--apply") options.apply = true;
    else if (arg === "--assume-verified") options.assumeVerified = true;
    else if (arg === "--details") options.details = true;
    else if (arg === "--baby" && mongoose.isValidObjectId(args[index + 1])) {
      options.babyIds = [...(options.babyIds ?? []), args[index + 1]];
      index += 1;
    } else throw new Error(USAGE);
  }
  return options;
};

(async () => {
  try {
    const { details, ...options } = parse(process.argv.slice(2));
    await connectDB();
    const { babies, ...summary } = await reconcileImmunizationBookings(options);
    console.log(JSON.stringify(details ? { ...summary, babies } : summary, null, 2));
    if (summary.failed || summary.duplicates) process.exitCode = 1;
  } catch (error) {
    console.error(`Immunization booking reconcile failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
