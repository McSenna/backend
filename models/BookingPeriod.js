"use strict";

const mongoose = require("mongoose");

// One row per month that opened to resident booking. The unique key is what makes
// opening idempotent; the window itself is worked out from the date, not read here.
const BookingPeriodSchema = new mongoose.Schema(
  {
    monthKey: { type: String, required: true, unique: true },
    opensOn: { type: String, required: true },
    openedAt: { type: Date, required: true },
    // The month already open when this feature was first deployed is not announced.
    silent: { type: Boolean, default: false },
    // Null until every resident's notice is written, so an interrupted run finishes later.
    notifiedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

module.exports = mongoose.model("BookingPeriod", BookingPeriodSchema, "booking_periods");
