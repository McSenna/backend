"use strict";
// Everything the midwife's "Complete immunization visit" screen needs for one visit, found by the
// appointment's linked baby id. A visit without that link returns `linked: false`: the screen never
// looks a baby up by name, birth date or mother (kape, 2026-11-26).
const Appointment = require("../../models/Appointment");
const Baby = require("../../models/Baby");
const visitConfig = require("../../config/immunizationVisit");
const { getCategory } = require("../../config/consultationCategories");
const { badRequest, notFound } = require("../../utils/AppError");
const { assertValidObjectId } = require("../../utils/objectId");
const { assertMidwife } = require("./access");
const { todayManila } = require("./calendar");
const { getChecklist } = require("./checklistService");
const { isVisitCompletionOpen } = require("./completionWindow");
const { loadVaccineStock } = require("./vaccineStock");

const settings = () => ({
  sites: visitConfig.SITES,
  routeCodes: visitConfig.ROUTE_CODES,
  skipReasons: visitConfig.SKIP_REASONS,
  vitals: visitConfig.VITALS,
  expiryHintDays: visitConfig.EXPIRY_HINT_DAYS,
  notesMaxLength: visitConfig.NOTES_MAX_LENGTH,
  immunizationDays: getCategory("immunization").serviceWeekdays,
  completionOpen: isVisitCompletionOpen(),
});

const scheduleView = (schedule) => ({
  version: schedule.version,
  activationStatus: schedule.activationStatus,
  dueWindowDays: schedule.dueWindowDays,
  slots: schedule.slots.map(({ key, label, days, months }) => ({ key, label, days, months })),
  vaccines: schedule.vaccines.map(({ key, name, shortName, route, minIntervalDays, doses }) => ({
    key, name, shortName, route, minIntervalDays, doses: doses.map(({ key: doseKey, label, slot }) => ({ key: doseKey, label, slot })),
  })),
});

const getVisitContext = async (user, body) => {
  assertMidwife(user);
  const appointmentId = assertValidObjectId(body.appointmentId, "appointment");
  const appointment = await Appointment.findById(appointmentId).select("consultationType status slotStart immunizationBabyId").lean();
  if (!appointment) throw notFound("This appointment is unavailable. Refresh the queue.");
  if (appointment.consultationType !== "immunization") throw badRequest("Choose an immunization appointment.");
  const visit = {
    appointmentId: String(appointment._id),
    status: appointment.status,
    visitDay: appointment.slotStart ? todayManila(appointment.slotStart) : null,
  };
  const baby = appointment.immunizationBabyId
    ? await Baby.findById(appointment.immunizationBabyId).select("motherMasterResidentId").lean()
    : null;
  if (!baby) return { linked: false, visit };

  const checklist = await getChecklist(user, { babyId: String(baby._id), motherMasterResidentId: baby.motherMasterResidentId });
  const today = todayManila();
  const given = checklist.history
    .filter((row) => row.state === "administered" && row.administeredOn)
    .map((row) => ({ doseKey: row.doseKey, administeredOn: row.administeredOn }));
  return {
    linked: true,
    visit,
    today,
    baby: { _id: String(checklist.baby._id), name: checklist.baby.name, dateOfBirth: checklist.baby.dateOfBirth, sex: checklist.baby.sex ?? null },
    mother: checklist.mother,
    schedule: scheduleView(checklist.schedule),
    given,
    stock: await loadVaccineStock(checklist.schedule.vaccines.map((vaccine) => vaccine.key), today),
    settings: settings(),
  };
};

module.exports = { getVisitContext };
