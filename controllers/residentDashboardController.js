"use strict";

const Appointment = require("../models/Appointment");
const MedicalRecord = require("../models/MedicalRecord");
const Notification = require("../models/Notification");
const User = require("../models/User");
const asyncHandler = require("../utils/asyncHandler");
const { notFound } = require("../utils/AppError");
const { HTTP_STATUS } = require("../utils/errorCodes");
const { residentRecordFilter } = require("../services/medicalRecord/residentRecordQuery");
const { isPreConsultationDue } = require("../services/preConsultation/residentRequirement");

const UPCOMING_STATUSES = ["pending", "confirmed", "rescheduled"];

const ATTENDED_STATUSES = ["confirmed", "rescheduled"];

const COMPLETED_STATUS = "completed";

const getResidentDashboard = asyncHandler(async (req, res) => {
  const residentId = req.user.userId;
  const now = new Date();

  const resident = await User.findById(residentId)
    .select("fullname email profilePhoto role preConsultationStatus")
    .lean();

  if (!resident) {
    throw notFound("Your resident profile could not be found.");
  }

  const ownedByResident = { resident: residentId };

  const [
    upcomingAppointments,
    completedAppointments,
    medicalRecords,
    unreadAnnouncements,
    nextAppointmentRow,
  ] = await Promise.all([
    Appointment.countDocuments({
      ...ownedByResident,
      status: { $in: UPCOMING_STATUSES },
      $or: [{ slotStart: null }, { slotStart: { $gte: now } }],
    }),

    Appointment.countDocuments({ ...ownedByResident, status: COMPLETED_STATUS }),

    residentRecordFilter(residentId).then((filter) => MedicalRecord.countDocuments(filter)),

    Notification.countDocuments({ recipient: residentId, isRead: false }),

    Appointment.findOne({
      ...ownedByResident,
      status: { $in: ATTENDED_STATUSES },
      slotStart: { $ne: null, $gte: now },
    })
      .sort({ slotStart: 1 })
      .select("consultationType status slotStart slotEnd assignedBy missionSchedule queueNumber")
      .populate("assignedBy", "fullname role")
      .lean(),
  ]);

  const firstName = String(resident.fullname || "").trim().split(/\s+/)[0] || "";

  return res.status(HTTP_STATUS.OK).json({
    success: true,
    message: "Dashboard loaded successfully.",
    dashboard: {
      resident: {
        id: String(resident._id),
        fullname: resident.fullname || "",
        firstName,
        profilePhoto: resident.profilePhoto || null,
      },
      statistics: {
        upcomingAppointments,
        completedAppointments,
        medicalRecords,
        unreadAnnouncements,
      },
      // Existing records suppress the form. Residents without a record remain due
      // until the form is completed, including older accounts with no status field.
      preConsultation: {
        due: isPreConsultationDue({
          preConsultationStatus: resident.preConsultationStatus,
          medicalRecordCount: medicalRecords,
        }),
      },
      nextAppointment: nextAppointmentRow
        ? {
            id: String(nextAppointmentRow._id),
            consultationType: nextAppointmentRow.consultationType,
            status: nextAppointmentRow.status,
            slotStart: nextAppointmentRow.slotStart,
            slotEnd: nextAppointmentRow.slotEnd,
            assignedTo: nextAppointmentRow.assignedBy?.fullname || null,
          }
        : null,
    },
  });
});

module.exports = { getResidentDashboard, UPCOMING_STATUSES, ATTENDED_STATUSES };
