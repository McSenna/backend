"use strict";
// The resident sees the same queue number the confirmation notice gave: the Nth 10-minute
// position of the Thursday 8:00 to 12:00 session, on booked immunization visits only.
const assert = require("node:assert/strict");
const { queueNumberOf, residentQueueNumber } = require("../../services/immunization/queueNumber");
const { appointmentForResident } = require("../../services/medicalRecord/residentRecordView");

const manila = (local) => new Date(`${local}:00+08:00`).toISOString();
const visit = (overrides) => ({ consultationType: "immunization", status: "confirmed", slotStart: manila("2026-12-03T08:20"), ...overrides });

// Positions count from 8:00 in 10-minute steps.
assert.equal(queueNumberOf(manila("2026-12-03T08:00")), 1, "first position");
assert.equal(queueNumberOf(manila("2026-12-03T08:20")), 3, "third position");
assert.equal(queueNumberOf(manila("2026-12-03T10:50")), 18, "last position before 11 AM");
assert.equal(queueNumberOf(manila("2026-12-03T08:05")), null, "not a position start");
assert.equal(queueNumberOf(manila("2026-12-03T12:00")), null, "after the session");
assert.equal(queueNumberOf(null), null, "no time yet");
assert.equal(queueNumberOf("not a date"), null, "unreadable time");

// Only visits that still hold their place carry a number.
assert.equal(residentQueueNumber(visit()), 3);
assert.equal(residentQueueNumber(visit({ status: "rescheduled" })), 3);
assert.equal(residentQueueNumber(visit({ status: "processing" })), 3);
for (const status of ["pending", "completed", "cancelled", "declined"]) {
  assert.equal(residentQueueNumber(visit({ status })), null, `${status} has no number`);
}
assert.equal(residentQueueNumber(visit({ consultationType: "bp_monitoring" })), null, "other services have no number");
assert.equal(residentQueueNumber(visit({ slotStart: null })), null, "no time, no number");

// The resident payload carries it, and the stored row is left alone.
const row = visit();
const view = appointmentForResident(row);
assert.equal(view.queueNumber, 3);
assert.equal("queueNumber" in row, false, "the source row is not mutated");
assert.equal(appointmentForResident(visit({ status: "cancelled" })).queueNumber, null);
const withRecord = appointmentForResident(visit({ medicalRecord: { _id: "r1", notes: "staff only" } }));
assert.equal(withRecord.queueNumber, 3);
assert.equal(withRecord.medicalRecord.notes, undefined, "staff-only fields are still stripped");

console.log("immunizationQueueNumber: ok");
