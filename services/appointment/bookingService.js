"use strict";

const { appointmentForResident } = require("../medicalRecord/residentRecordView");
const Appointment = require("../../models/Appointment");
const User = require("../../models/User");
const MedicalRecord = require("../../models/MedicalRecord");
const { isWeeklyService } = require("../../config/consultationCategories");
const { announceAutoConfirm } = require("../triage/autoConfirmNotifier");
const { parseRequestKey, parseServiceKey } = require("./bookingRequest");
const { findEarlierBooking, recoverFromDuplicateKey } = require("./bookingReplay");
const { parseQueuedRequest } = require("../doctorQueue/request");
const { commitQueuedRequest } = require("../doctorQueue/submit");
const { announceQueued } = require("../doctorQueue/notifications");
const { allocateQueuedRequests } = require("../doctorQueue/allocation");
const { notFound, badRequest, forbidden } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { residentRecordFilter } = require("../medicalRecord/residentRecordQuery");
const { isPreConsultationDue } = require("../preConsultation/residentRequirement");

// Residents see who is on duty by name only; nothing else about the doctor is sent.
const MISSION_POPULATE = {
  path: "missionSchedule",
  select: "date morningStart morningEnd afternoonStart afternoonEnd providers",
  populate: { path: "providers", select: "fullname" },
};

const loadBookedAppointment = (id, residentId) =>
  Appointment.findOne({_id:id,resident:residentId})
    .populate("resident", "fullname email dateOfBirth")
    .populate("preferredProvider", "fullname role")
    .populate(MISSION_POPULATE)
    .lean();

/** Residents request a service; the server exposes no scheduling choices. */
const listBookingOptions = async (consultationType) => {
  const key = parseServiceKey(consultationType);
  return { consultationType: key, scheduling: isWeeklyService(key) ? "automatic" : "queue" };
};
const schedulingOf = (categoryKey) => isWeeklyService(categoryKey) ? "automatic" : "queue";

/**
 * What happens after a new request or booking is saved. A booking is confirmed
 * already. A queued request is acknowledged first, then offered to every
 * upcoming mission, so a resident whose request lands on an open mission hears
 * "queued" and then "confirmed", in that order, and nothing is announced unsaved.
 */
const announceSaved = async (scheduling, appointment, resident) => {
  if (scheduling !== "queue") {
    announceAutoConfirm({
      appointment: { consultationType: appointment.consultationType, resident },
      updated: appointment,
      staffId: null,
      doctorLabel: null,
    });
    return;
  }
  await announceQueued(appointment);
  await allocateQueuedRequests({ route: "resident-request" });
};

/**
 * Saves a resident's booking or request. The resident is the signed-in user;
 * the body requests a service. Every date and time is assigned on the server.
 */
const bookAppointment = async ({ residentId, payload = {} }) => {
  const now = new Date();
  require("../automaticScheduling/rules").rejectResidentSchedule(payload);
  const categoryKey = parseServiceKey(payload.consultationType);
  const requestKey = parseRequestKey(payload.requestKey);
  const scheduling = schedulingOf(categoryKey);
  const { parse, commit } = isWeeklyService(categoryKey)
    ? { parse: parseQueuedRequest, commit: require("../automaticScheduling/booking").commitAutomaticRequest }
    : { parse: parseQueuedRequest, commit: commitQueuedRequest };
  const request = parse(categoryKey, { ...payload, description: payload.description || (categoryKey === "immunization" ? "Immunization service request" : "") }, now);

  const resident = await User.findById(residentId).lean();
  if (!resident) {
    throw notFound("Your account could not be found.", ERROR_CODES.USER_NOT_FOUND);
  }

  const recordFilter = await residentRecordFilter(resident._id);
  const medicalRecordCount = await MedicalRecord.countDocuments(recordFilter);
  if (isPreConsultationDue({
    preConsultationStatus: resident.preConsultationStatus,
    medicalRecordCount,
  })) {
    throw badRequest(
      "Complete your pre-consultation form before booking an appointment.",
      ERROR_CODES.VALIDATION_ERROR
    );
  }

  const earlier = await findEarlierBooking(resident._id, requestKey)?.lean();
  const saved = earlier
    ? { appointment: earlier, replayed: true }
    : await (categoryKey === "immunization"
        ? require("../automaticScheduling/immunizationRequest").requestImmunization({ resident, payload, requestKey, now })
        : commit({ request, resident, requestKey, now })).catch((error) =>
        recoverFromDuplicateKey(error, { residentId: resident._id, requestKey })
      );
  let { appointment } = saved;
  const { replayed, providerId } = saved;
  if (appointment.supersededBy) {
    appointment = await Appointment.findOne({_id:appointment.supersededBy,resident:resident._id}).lean();
    if (!appointment) throw forbidden('This assigned appointment is no longer linked to your account.');
  }
  if (String(appointment.resident?._id ?? appointment.resident) !== String(resident._id)) throw forbidden('This assigned appointment is no longer linked to your account.');
  await require('../immunization/appointmentAccess').assertAppointmentLink(appointment);

  // Only after the write has committed. A replay of a queued request repeats
  // the receipt, which its dedupe key turns into a no-op once it was delivered,
  // so a first try that saved but lost its notification is still acknowledged.
  if (!replayed && isWeeklyService(categoryKey) && categoryKey !== 'immunization' && appointment.slotStart) announceAutoConfirm({appointment:{consultationType:categoryKey,resident},updated:appointment,staffId:null,doctorLabel:null,sendNotifications:false});
  if (!replayed && !isWeeklyService(categoryKey)) await announceSaved(scheduling, appointment, resident);
  // Never once placed: a late "queued" after "confirmed" would read as a step back.
  else if (scheduling === "queue" && appointment.status === "pending") await announceQueued(appointment);

  const populated=await loadBookedAppointment(appointment._id,resident._id);
  if (!populated) throw forbidden('This assigned appointment is no longer linked to your account.');
  await require('../immunization/appointmentAccess').assertAppointmentLink({...populated,resident:populated.resident?._id ?? populated.resident});
  return {
    populated: appointmentForResident(populated),
    replayed,
    categoryKey: appointment.consultationType,
    providerId,
    scheduling,
  };
};

// The resident list's row shape, shared with realtime/publishers/appointments.js.
const residentAppointmentQuery = (filter) =>
  Appointment.find(filter)
    .populate(MISSION_POPULATE)
    .populate("preferredProvider", "fullname role")
    .populate("assignedBy", "fullname role")
    .populate("completedBy", "fullname role")
    .populate("medicalRecord");

const listResidentAppointments = async (residentId) => {
  const rows = await require('../immunization/appointmentAccess').protectedAppointmentRows(await residentAppointmentQuery({ resident: residentId }).sort({ createdAt: -1 }).lean());
  return rows.map(appointmentForResident);
};

module.exports = { bookAppointment, listBookingOptions, listResidentAppointments, residentAppointmentQuery };
