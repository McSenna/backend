"use strict";

// A resident's cancel and reschedule answers carry the appointment with its linked
// medical record. Care team notes and audit fields must never ride along.
const assert = require("node:assert/strict");

const servicePath = require.resolve("../../services/appointment/residentActionService");
const appointment = {
  _id: "6a0000000000000000000001",
  resident: "u1",
  status: "cancelled",
  medicalRecord: { _id: "r1", diagnosis: "Test diagnosis", notes: "Test care team note", revisions: [{ reason: "x" }] },
};
require.cache[servicePath] = {
  id: servicePath,
  filename: servicePath,
  loaded: true,
  exports: {
    cancelAppointmentByResident: async () => ({ appointment, alreadyCancelled: true }),
    rescheduleAppointmentByResident: async () => ({ appointment }),
    getRescheduleOptionsForAppointment: async () => ({}),
  },
};

const controller = require("../../controllers/appointment/residentActionController");

const run = async (handler) => {
  let sent = null;
  const res = { json: (body) => { sent = body; return res; } };
  const req = { params: { id: appointment._id }, body: {}, query: {}, user: { userId: "u1", role: "resident" } };
  await handler(req, res, (error) => { throw error; });
  return sent;
};

(async () => {
  const cancelled = await run(controller.cancelAppointment);
  assert.equal(cancelled.appointment.medicalRecord.notes, undefined, "cancel: care team notes stripped");
  assert.equal(cancelled.appointment.medicalRecord.revisions, undefined, "cancel: audit trail stripped");
  assert.equal(cancelled.appointment.medicalRecord.diagnosis, "Test diagnosis", "cancel: the resident's own record stays");

  const moved = await run(controller.rescheduleAppointment);
  assert.equal(moved.appointment.medicalRecord.notes, undefined, "reschedule: care team notes stripped");
  console.log("residentActionPayload: ok");
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
