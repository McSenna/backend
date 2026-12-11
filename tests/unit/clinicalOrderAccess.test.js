"use strict";

const assert = require("node:assert/strict");
const access = require("../../services/clinicalOrder/orderAccess");

const user = (role) => ({ userId: `TEST-${role}`, role });
const doctor = user("doctor");
const midwife = user("midwife");
const bhw = user("bhw");
const admin = user("admin");
const resident = user("resident");
const forbidden = (error) => error.statusCode === 403;

// Prescribing: the doctor, on doctor services only.
for (const service of ["general_checkup", "consultation"]) {
  assert.doesNotThrow(() => access.assertMayPrescribe(doctor, service), `doctor prescribes on ${service}`);
}
for (const service of ["prenatal", "immunization", "bp_checking"]) {
  assert.throws(() => access.assertMayPrescribe(doctor, service), forbidden, `no prescriptions on ${service}`);
}
for (const who of [midwife, bhw, admin, resident]) {
  for (const service of ["general_checkup", "consultation", "prenatal"]) {
    assert.throws(() => access.assertMayPrescribe(who, service), forbidden, `${who.role} never prescribes (${service})`);
  }
}

// Lab ordering, cancelling and reviewing: doctor and midwife, for services they run.
assert.doesNotThrow(() => access.assertMayOrderLab(doctor, "general_checkup"));
assert.doesNotThrow(() => access.assertMayOrderLab(doctor, "consultation"));
assert.doesNotThrow(() => access.assertMayOrderLab(midwife, "prenatal"));
assert.throws(() => access.assertMayOrderLab(midwife, "consultation"), forbidden, "midwife does not order on doctor services");
assert.throws(() => access.assertMayOrderLab(doctor, "prenatal"), forbidden, "doctor does not order on midwife services");
assert.throws(() => access.assertMayOrderLab(midwife, "immunization"), forbidden, "immunization has no lab step");
for (const who of [bhw, admin, resident]) {
  assert.throws(() => access.assertMayOrderLab(who, "general_checkup"), forbidden, `${who.role} never orders or reviews`);
}

// Progress and results: the BHW on every lab service, clinicians on their own.
for (const service of ["general_checkup", "consultation", "prenatal"]) {
  assert.doesNotThrow(() => access.assertMayUpdateLabProgress(bhw, service), `BHW updates ${service}`);
}
assert.throws(() => access.assertMayUpdateLabProgress(bhw, "bp_checking"), forbidden, "BP checking has no lab step");
assert.doesNotThrow(() => access.assertMayUpdateLabProgress(midwife, "prenatal"));
assert.throws(() => access.assertMayUpdateLabProgress(midwife, "general_checkup"), forbidden);
assert.throws(() => access.assertMayUpdateLabProgress(admin, "general_checkup"), forbidden, "admin is read-only");
assert.throws(() => access.assertMayUpdateLabProgress(resident, "general_checkup"), forbidden);

// Reading follows the record's read scope; residents go through ownership instead.
assert.equal(access.mayReadOrders(admin, "prenatal"), true, "admin reads every service");
assert.equal(access.mayReadOrders(bhw, "consultation"), true, "BHW reads every service");
assert.equal(access.mayReadOrders(doctor, "prenatal"), false, "doctor reads only doctor services");
assert.equal(access.mayReadOrders(midwife, "consultation"), false, "midwife reads only midwife services");
assert.equal(access.mayReadOrders(resident, "consultation"), false, "residents never pass the staff check");
assert.throws(() => access.assertMayReadOrders(doctor, "prenatal"), forbidden);

// Drafts belong to the doctor who started them.
const draft = { serviceType: "consultation", prescriber: "TEST-doctor" };
assert.doesNotThrow(() => access.assertMayEditDraft(doctor, draft));
assert.throws(() => access.assertMayEditDraft({ userId: "TEST-other-doctor", role: "doctor" }, draft), forbidden, "another doctor cannot edit the draft");
assert.throws(() => access.assertMayEditDraft(doctor, { ...draft, serviceType: "prenatal" }), forbidden);

// Capabilities mirror the assertions, for the screens.
assert.deepEqual(access.orderCapabilities(doctor, "consultation"), { canPrescribe: true, canOrderLab: true, canUpdateLab: true, canReviewLab: true });
assert.deepEqual(access.orderCapabilities(midwife, "prenatal"), { canPrescribe: false, canOrderLab: true, canUpdateLab: true, canReviewLab: true });
assert.deepEqual(access.orderCapabilities(bhw, "prenatal"), { canPrescribe: false, canOrderLab: false, canUpdateLab: true, canReviewLab: false });
assert.deepEqual(access.orderCapabilities(admin, "consultation"), { canPrescribe: false, canOrderLab: false, canUpdateLab: false, canReviewLab: false });

console.log("Clinical order access: doctor-only prescribing, service-scoped labs, BHW progress, admin read-only passed");
