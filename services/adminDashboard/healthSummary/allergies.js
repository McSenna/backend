"use strict";

// What residents answered to "Do you have any allergies?" on the health background form.
// Only the answer is counted; the details they typed are never read here.
const PreConsultation = require("../../../models/PreConsultation");
const User = require("../../../models/User");
const { PRE_CONSULTATION_ANSWERS, PRE_CONSULTATION_STATUS } = require("../../../config/preConsultation");

const answerCounts = () =>
  PreConsultation.aggregate([
    { $lookup: { from: User.collection.name, localField: "resident", foreignField: "_id", as: "account" } },
    { $match: { "account.role": "resident" } },
    { $group: { _id: "$allergies.answer", count: { $sum: 1 } } },
  ]);

const loadAllergySummary = async () => {
  const [groups, notAnswered] = await Promise.all([
    answerCounts(),
    User.countDocuments({ role: "resident", preConsultationStatus: PRE_CONSULTATION_STATUS.REQUIRED }),
  ]);
  const counts = Object.fromEntries(PRE_CONSULTATION_ANSWERS.map((answer) => [answer, 0]));
  for (const group of groups) if (group._id in counts) counts[group._id] = group.count;
  return { yes: counts.yes, unsure: counts.unsure, no: counts.no, notAnswered };
};

module.exports = { loadAllergySummary };
