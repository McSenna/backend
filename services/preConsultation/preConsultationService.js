"use strict";

const PreConsultation = require("../../models/PreConsultation");
const User = require("../../models/User");
const { PRE_CONSULTATION_STATUS } = require("../../config/preConsultation");
const { runInTransaction } = require("../inventory/transactionRunner");

/**
 * Saves the resident's answers and marks the form complete, together. Without a
 * transaction the two writes still land in this order, and a retry repeats both
 * safely, so a failure in between never shows the form as done without answers.
 */
const savePreConsultation = async ({ residentId, answers }) => {
  const now = new Date();

  return runInTransaction(async (session) => {
    const saved = await PreConsultation.findOneAndUpdate(
      { resident: residentId },
      { $set: answers, $setOnInsert: { resident: residentId, completedAt: now } },
      { upsert: true, returnDocument: "after", runValidators: true, session, includeResultMetadata: true }
    );

    await User.updateOne(
      { _id: residentId, role: "resident" },
      { $set: { preConsultationStatus: PRE_CONSULTATION_STATUS.COMPLETED } },
      { session }
    );

    return {
      created: !saved.lastErrorObject?.updatedExisting,
      completedAt: saved.value.completedAt,
    };
  });
};

module.exports = { savePreConsultation };
