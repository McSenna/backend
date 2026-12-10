"use strict";

const asyncHandler = require("../utils/asyncHandler");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { createSystemLog } = require("../services/systemLogService");
const { readPreConsultation } = require("../services/preConsultation/preConsultationPayload");
const { savePreConsultation } = require("../services/preConsultation/preConsultationService");
const { PRE_CONSULTATION_STATUS } = require("../config/preConsultation");

/**
 * PUT /resident/pre-consultation: the signed-in resident's own answers. The
 * route takes no account id, so a resident can only ever write their own.
 * The reply and the log carry no answers.
 */
const savePreConsultationForm = asyncHandler(async (req, res) => {
  const answers = readPreConsultation(req.body);
  const { created, completedAt } = await savePreConsultation({ residentId: req.user.userId, answers });

  await createSystemLog({
    req,
    action: created ? "RECORD_CREATED" : "RECORD_UPDATED",
    role: "resident",
    description: created
      ? "Resident completed the pre-consultation form"
      : "Resident updated the pre-consultation form",
    resource: "PreConsultation",
  });

  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: "Your pre-consultation form is saved.",
    preConsultation: { status: PRE_CONSULTATION_STATUS.COMPLETED, completedAt },
  });
});

module.exports = { savePreConsultationForm };
