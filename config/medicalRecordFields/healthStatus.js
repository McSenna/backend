"use strict";

// The patient's status at the end of a visit. It replaced the old yes/no
// "Follow-up required" switch; followUpRequired is still stored, derived from
// the status, so follow-up texts and older readers keep working.
const HEALTH_STATUS_OPTIONS = Object.freeze([
  Object.freeze({ value: "good", label: "Good" }),
  Object.freeze({ value: "for_monitoring", label: "For monitoring" }),
  Object.freeze({ value: "needs_follow_up", label: "Needs follow-up" }),
]);

const HEALTH_STATUSES = Object.freeze(HEALTH_STATUS_OPTIONS.map((option) => option.value));

// Statuses that ask the patient to come back, so they carry a follow-up date.
const FOLLOW_UP_STATUSES = Object.freeze(["for_monitoring", "needs_follow_up"]);

const isFollowUpStatus = (status) => FOLLOW_UP_STATUSES.includes(status);

module.exports = { HEALTH_STATUS_OPTIONS, HEALTH_STATUSES, FOLLOW_UP_STATUSES, isFollowUpStatus };
