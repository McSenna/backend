"use strict";

const mongoose = require("mongoose");

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

const SOURCES = Object.freeze({ MANUAL: "manual", NATIONAL: "national" });

// A day or an inclusive run of days the health center takes no bookings.
// Dates are Asia/Manila calendar days kept as "YYYY-MM-DD", the same keys the
// booking calendars use, so a range never shifts with a server or phone clock
// and string order is date order.
//
// "manual" holidays are typed in by staff. "national" ones are copied from the
// public holiday feed (services/holiday/nationalHolidaySync.js), one day each,
// keyed by `externalKey`; staff cannot edit them, only hide a wrong one, and a
// hidden one stays hidden through every later sync.
const HolidaySchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    startDate: { type: String, required: true, match: DAY_KEY },
    endDate: { type: String, required: true, match: DAY_KEY },
    source: { type: String, enum: Object.values(SOURCES), default: SOURCES.MANUAL },
    externalKey: { type: String, default: null },
    hidden: { type: Boolean, default: false },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      required: function requiredForManual() {
        return this.source === SOURCES.MANUAL;
      },
    },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

// "Which holiday covers this day" reads startDate <= day and endDate >= day.
HolidaySchema.index({ startDate: 1, endDate: 1 });
// One row per feed holiday, so a repeated or concurrent sync never doubles a day.
HolidaySchema.index(
  { externalKey: 1 },
  { unique: true, partialFilterExpression: { externalKey: { $type: "string" } } }
);

module.exports = mongoose.model("Holiday", HolidaySchema, "holidays");
module.exports.HOLIDAY_SOURCES = SOURCES;
