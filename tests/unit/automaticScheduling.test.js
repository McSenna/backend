'use strict';
process.env.TZ = 'Asia/Manila';
const assert = require('node:assert/strict');
const { getCategory } = require('../../config/consultationCategories');
assert.deepEqual(getCategory('prenatal').serviceWeekdays, [4], 'prenatal only runs Thursday');
assert.deepEqual(getCategory('prenatal').serviceWindows, [{start:'13:00',end:'17:00'}]);
assert.deepEqual(getCategory('immunization').serviceWindows, [{start:'08:00',end:'11:00'}]);
const { prenatalPlan, qualifiesForMonitoring, rejectResidentSchedule } = require('../../services/automaticScheduling/rules');
for (const [weeks, target] of [[12,20],[20,26],[26,30],[30,34],[34,36],[36,38],[38,40]]) {
  assert.equal(prenatalPlan({weeks, days:0, encounterOn:'2026-12-10'}).milestone, target);
}
assert.equal(prenatalPlan({weeks:40,encounterOn:'2026-12-10'}).milestone, null);
assert.equal(prenatalPlan({weeks:12,days:3,encounterOn:'2026-12-10'}).dueOn, '2027-02-01');
assert.ok(prenatalPlan({weeks:25,encounterOn:'2026-12-10'}).review);
assert.equal(qualifiesForMonitoring({serviceType:'consultation',providerRole:'doctor',diagnosis:'Hypertension',healthStatus:'for_monitoring'}), true);
assert.equal(qualifiesForMonitoring({serviceType:'general_checkup',providerRole:'doctor',diagnosis:'High blood pressure',healthStatus:'for_monitoring'}), true);
for (const diagnosis of ['', 'No hypertension', 'Family history of hypertension', 'Rule out hypertension']) {
  assert.equal(qualifiesForMonitoring({serviceType:'consultation',providerRole:'doctor',diagnosis,healthStatus:'for_monitoring',serviceDetails:{systolic:180,diastolic:120}}),false);
}
for (const field of ['slotStart','slotEnd','appointmentDate','missionScheduleId','clinicalDueOn','prenatalMilestone','assignedAt','scheduledProvider']) {
  assert.throws(() => rejectResidentSchedule({[field]:null}), /assigned automatically/);
}
assert.doesNotThrow(() => rejectResidentSchedule({consultationType:'bp_checking',description:'Check',requestKey:'request-123'}));
console.log('Automatic scheduling rules passed');
