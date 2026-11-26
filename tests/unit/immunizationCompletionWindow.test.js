"use strict";
// Immunization visits close only during the session (kape, 2026-11-26): Thursday from 8:00 AM
// to 12:00 noon, Manila time, from the immunization category's day and hours.
const assert = require("node:assert/strict");
const { isVisitCompletionOpen, assertVisitCompletionOpen } = require("../../services/immunization/completionWindow");

const manila = (local) => new Date(`${local}:00+08:00`);

// Thursday 2026-11-26, Manila.
assert.equal(isVisitCompletionOpen(manila("2026-11-26T07:59")), false, "before the session");
assert.equal(isVisitCompletionOpen(manila("2026-11-26T08:00")), true, "the session opens at 8:00");
assert.equal(isVisitCompletionOpen(manila("2026-11-26T11:59")), true, "still inside the session");
assert.equal(isVisitCompletionOpen(manila("2026-11-26T12:00")), false, "closed at noon");
assert.equal(isVisitCompletionOpen(manila("2026-11-26T15:00")), false, "Thursday afternoon");
// Other days, even inside the same hours.
assert.equal(isVisitCompletionOpen(manila("2026-11-25T09:00")), false, "Wednesday");
assert.equal(isVisitCompletionOpen(manila("2026-11-27T09:00")), false, "Friday");

// Manila's day and hour, whatever the server's zone: these UTC instants straddle the Manila dates.
assert.equal(isVisitCompletionOpen(new Date("2026-11-26T00:30:00Z")), true, "08:30 Thursday in Manila is 00:30 UTC");
assert.equal(isVisitCompletionOpen(new Date("2026-11-25T23:30:00Z")), false, "07:30 Thursday in Manila is still Wednesday in UTC");
assert.equal(isVisitCompletionOpen(new Date("2026-11-26T16:30:00Z")), false, "00:30 Friday in Manila is Thursday in UTC");

// The refusal carries its own code and says when completion is possible.
assert.doesNotThrow(() => assertVisitCompletionOpen(manila("2026-11-26T09:00")));
assert.throws(() => assertVisitCompletionOpen(manila("2026-11-25T09:00")), (error) => {
  assert.equal(error.statusCode ?? error.status, 409);
  assert.equal(error.code, "VISIT_COMPLETION_WINDOW_CLOSED");
  assert.match(error.message, /Thursday from 8:00 AM to 12:00 PM/);
  return true;
});

console.log("Immunization visit completion window passed");
