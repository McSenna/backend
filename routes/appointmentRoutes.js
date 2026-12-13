"use strict";

const express = require("express");
const auth = require("../middleware/authMiddleware");
const roleCheck = require("../middleware/roleMiddleware");
const missionController = require("../controllers/missionController");
const appointmentController = require("../controllers/appointmentController");
const medicalRecordController = require("../controllers/medicalRecordController");
const intakeController = require("../controllers/provider/intakeController");
const walkInController = require("../controllers/appointment/walkInController");
const upcomingController = require("../controllers/appointment/upcomingController");
const schedulingController = require("../controllers/appointment/schedulingController");
const { redactIntakeForDoctors } = require("../middleware/intakeRedaction");

const router = express.Router();

const RESIDENT = ["resident"];

const STAFF_READ = ["doctor", "admin", "midwife", "bhw"];
const CLINICAL_WRITE = ["doctor", "midwife", "bhw"];

// A clinical line moves the visits it runs; a resident or admin keeps the older handlers.
const byActor = (clinical, others) => (req, res, next) =>
  (CLINICAL_WRITE.includes(req.user.role) ? clinical : others)(req, res, next);

const STAFF_ADMIN = ["doctor", "admin", "midwife"];

const MISSION_MANAGE = ["doctor", "admin"];

const RESIDENT_OR_STAFF = ["resident", "doctor", "admin", "midwife"];
const RESCHEDULE_ROLES = [...RESIDENT_OR_STAFF, "bhw"];

router.get("/consultation-categories", auth, missionController.getConsultationCategories);
router.get("/appointment-providers", auth, appointmentController.listServiceProviders);

router.post("/appointments", auth, roleCheck(RESIDENT), appointmentController.createAppointment);
router.get("/appointments/booking-options", auth, roleCheck(RESIDENT), appointmentController.getBookingOptions);
router.get("/appointments/booking-window", auth, roleCheck(["resident", ...STAFF_READ]), appointmentController.getBookingWindow);
router.get("/appointments/me", auth, roleCheck(RESIDENT), appointmentController.getMyAppointments);

router.get("/appointments/:id/reschedule-options", auth, redactIntakeForDoctors, roleCheck(RESCHEDULE_ROLES), byActor(schedulingController.visitRescheduleOptions, appointmentController.getRescheduleOptions));
router.patch("/appointments/:id/reschedule", auth, redactIntakeForDoctors, roleCheck(RESCHEDULE_ROLES), byActor(schedulingController.rescheduleVisit, appointmentController.rescheduleAppointment));
// Only the resident checks in, on the visit day; staff call in checked-in patients only.
router.patch("/appointments/:id/check-in", auth, roleCheck(RESIDENT), appointmentController.checkInAppointment);
router.patch("/appointments/:id/cancel", auth, redactIntakeForDoctors, roleCheck(RESIDENT_OR_STAFF), appointmentController.cancelAppointment);

// A clinical line adds someone who arrived without a booking.
router.post("/appointments/walk-in", auth, roleCheck(CLINICAL_WRITE), walkInController.addWalkIn);
router.post("/appointments/walk-in/residents", auth, roleCheck(CLINICAL_WRITE), walkInController.findWalkInResidents);

// A clinical line books a registered resident for a later day.
router.get("/appointments/upcoming/options", auth, roleCheck(CLINICAL_WRITE), upcomingController.upcomingOptions);
router.post("/appointments/upcoming", auth, roleCheck(CLINICAL_WRITE), upcomingController.addUpcoming);

// The clinical line that runs the visit moves a waiting patient up or back.
router.patch("/appointments/:id/priority", auth, redactIntakeForDoctors, roleCheck(CLINICAL_WRITE), appointmentController.setAppointmentPriority);

router.get("/appointments/pending", auth, redactIntakeForDoctors, roleCheck(STAFF_READ), appointmentController.getPendingAppointments);
router.get("/appointments", auth, redactIntakeForDoctors, roleCheck(STAFF_READ), appointmentController.listAppointments);
router.get("/appointments/schedule", auth, redactIntakeForDoctors, roleCheck(STAFF_READ), appointmentController.getMonthSchedule);
router.get("/appointments/overview", auth, roleCheck(STAFF_READ), appointmentController.getQueueOverview);
router.get("/appointments/analytics/by-category", auth, roleCheck(STAFF_READ), appointmentController.getAnalyticsByCategory);
router.get("/appointments/suggest-slot", auth, roleCheck(STAFF_ADMIN), appointmentController.suggestSlot);

router.get("/appointments/completion-forms", auth, roleCheck(STAFF_READ), medicalRecordController.getCompletionForms);
router.get("/appointments/completed", auth, roleCheck(STAFF_READ), medicalRecordController.listCompletedAppointments);
// A doctor visit's reason and notes, one visit at a time; doctors on duty and admins only.
router.get("/appointments/:id/intake", auth, roleCheck(["doctor", "admin"]), intakeController.readIntake);
router.patch("/appointments/:id/processing", auth, redactIntakeForDoctors, roleCheck(CLINICAL_WRITE), medicalRecordController.startProcessing);
router.post("/appointments/:id/complete", auth, redactIntakeForDoctors, roleCheck(CLINICAL_WRITE), medicalRecordController.completeAppointment);

router.get("/medical-records/me", auth, roleCheck(RESIDENT), medicalRecordController.getMyMedicalRecords);
router.post("/medical-records/me/search", auth, roleCheck(RESIDENT), medicalRecordController.searchMyMedicalRecords);
router.get("/medical-records/:id", auth, medicalRecordController.getMedicalRecord);

router.patch("/appointments/:id/assign", auth, redactIntakeForDoctors, roleCheck(STAFF_ADMIN), appointmentController.assignAppointment);
router.patch("/appointments/:id/reassign", auth, redactIntakeForDoctors, roleCheck(STAFF_ADMIN), appointmentController.reassignAppointment);
router.patch("/appointments/:id/reject", auth, redactIntakeForDoctors, roleCheck(STAFF_READ), appointmentController.rejectAppointment);

router.post("/mission-schedule", auth, roleCheck(MISSION_MANAGE), missionController.createMissionSchedule);
router.get("/mission-schedule", auth, roleCheck(RESIDENT_OR_STAFF), missionController.listMissionSchedules);
router.get("/mission-schedule/:id/available-slots", auth, roleCheck(RESIDENT_OR_STAFF), missionController.getAvailableSlots);
router.get("/mission-schedule/:id", auth, roleCheck(STAFF_ADMIN), missionController.getMissionSchedule);

router.patch("/mission-schedule/:id", auth, roleCheck(MISSION_MANAGE), missionController.updateMissionSchedule);
router.delete("/mission-schedule/:id", auth, roleCheck(MISSION_MANAGE), missionController.deleteMissionSchedule);

module.exports = router;
