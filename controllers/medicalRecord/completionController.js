"use strict";

const Appointment = require("../../models/Appointment");
const asyncHandler = require("../../utils/asyncHandler");
const { assertValidObjectId } = require("../../utils/objectId");
const { notFound, forbidden, badRequest } = require("../../utils/AppError");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const { createSystemLog } = require("../../services/systemLogService");
const { evaluateStockAlerts } = require("../../services/inventoryService");
const { can } = require("../../config/inventoryPermissions");
const {
  assertMayComplete,
  normalizeRole,
} = require("../../services/medicalRecord/serviceOwnership");
const { commitCompletion } = require("../../services/medicalRecord/completionService");
const { assertCompletionDayReached } = require("../../services/appointment/serviceDayRules");
const {
  alreadyCompletedResponse,
  assertCompletable,
  validateSubmission,
  loadCompletedPair,
} = require("./completionGuards");
const {
  buildDispensedSummary,
  buildDispensedSentence,
  buildInventoryTransactions,
} = require("../../services/medicalRecord/completionSummary");
const { readCompletionOrders } = require("../../services/clinicalOrder/completionOrders");
const { logCompletionOrders } = require("../../services/clinicalOrder/orderAudit");
const { forStaff } = require("../../services/clinicalOrder/orderView");
const { autoCallAfter } = require("../../services/queueCall/autoCall");

exports.completeAppointment = asyncHandler(async (req, res) => {
  const id = assertValidObjectId(req.params.id, "appointment");

  const existing = await Appointment.findById(id).populate("resident", "fullname").lean();
  if (!existing) {
    throw notFound("Appointment not found.", ERROR_CODES.APPOINTMENT_NOT_FOUND);
  }

  assertMayComplete(req.user, existing.consultationType);


  if (existing.status === "completed") {
    return alreadyCompletedResponse(res, existing._id, existing);
  }

  assertCompletable(existing.status);
  assertCompletionDayReached(existing);
  if (existing.consultationType === "immunization" && existing.status !== "completed") {
    throw badRequest("Record administered doses under the mother and baby in the immunization checklist. Appointment age or completion does not administer a vaccine.");
  }

  const { validation, dispense } = validateSubmission(existing.consultationType, req.body);
  // Read and authorized before anything is written: a refused order completes nothing.
  const orders = readCompletionOrders(req.user, existing.consultationType, req.body?.orders);

  const completedAt = new Date();
  const providerId = req.user.userId;
  const providerRole = normalizeRole(req.user);

  if (dispense.value.length > 0 && !can(providerRole, "stockOut")) {
    throw forbidden("You do not have permission to dispense inventory items.");
  }

  let recordId = null;
  let dispensed = [];
  let savedOrders = { prescriptions: [], labRequests: [] };
  let followUp = null;

  try {
    ({ recordId, dispensed, orders: savedOrders, followUp } = await commitCompletion({
      appointmentId: id,
      existing,
      validation,
      dispenseRequests: dispense.value,
      providerId,
      providerRole,
      completedAt,
      orders,
    }));
  } catch (error) {
    if (error?.code === 11000) {
      const appointment = await Appointment.findById(id).lean();
      return alreadyCompletedResponse(res, id, appointment);
    }
    throw error;
  }

  // The room is free now: the doctor's line calls the next checked-in patient.
  const nextCalled = await autoCallAfter({ visit: existing, trigger: "completion" });

  const [appointment, medicalRecord] = await loadCompletedPair(id, recordId);

  for (const entry of dispensed) {
    void evaluateStockAlerts(entry.item);
  }

  const dispensedSummary = buildDispensedSummary(dispensed);
  logCompletionOrders(req, savedOrders);

  void createSystemLog({
    req,
    action: "APPOINTMENT_COMPLETED",
    user: { _id: providerId, role: providerRole },
    role: providerRole,
    description: `Health worker completed an appointment and filed a medical record${buildDispensedSentence(dispensedSummary)}`,
    resource: "Appointment",
    resourceId: String(id),
    metadata: {
      serviceType: existing.consultationType,
      medicalRecordId: String(recordId),
      residentId: String(existing.resident?._id ?? existing.resident),
      completedAt: completedAt.toISOString(),
      healthStatus: validation.value.healthStatus,
      followUpRequired: validation.value.followUpRequired,
      itemsDispensed: dispensedSummary,
    },
  });

  if (followUp) {
    void createSystemLog({
      req,
      action: "APPOINTMENT_FOLLOW_UP_CREATED",
      user: { _id: providerId, role: providerRole },
      role: providerRole,
      description: "Doctor set a follow-up visit",
      resource: "Appointment",
      resourceId: String(followUp._id),
      metadata: { medicalRecordId: String(recordId), slotStart: followUp.slotStart.toISOString() },
    });
  }

  return res.status(HTTP_STATUS.CREATED).json({
    success: true,
    message: dispensedSummary.length
      ? "Appointment completed, medical record saved and inventory updated."
      : "Appointment completed and medical record saved.",
    appointment,
    medicalRecord,
    inventoryTransactions: buildInventoryTransactions(dispensed),
    orders: {
      prescriptions: savedOrders.prescriptions.map(forStaff),
      labRequests: savedOrders.labRequests.map(forStaff),
    },
    nextCalled: nextCalled ? { _id: nextCalled._id } : null,
  });
});
