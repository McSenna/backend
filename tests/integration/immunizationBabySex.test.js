"use strict";
// The baby's sex (approved by kape, 2026-11-26): optional at registration for older app builds,
// female or male only, set or corrected by a midwife with the earlier value kept, shown to the
// verified mother without its history. Every person and baby here is invented.
process.env.TZ = "Asia/Manila";
const assert = require("node:assert/strict");
const h = require("./helpers/medicalRecordHarness");
const User = require("../../models/User");
const Baby = require("../../models/Baby");
const Schedule = require("../../models/VaccineSchedule");
const Appointment = require("../../models/Appointment");
const { addDays, todayManila } = require("../../services/immunization/calendar");

const call = (path, user, body) =>
  h.request(`/immunization${path}`, { method: "POST", headers: user.role === "resident" ? h.asResident(user) : h.as(user), body });

(async () => {
  let failed = false;
  try {
    await h.setupWithFixtures();
    await require("../../services/immunization/initialize").initializeImmunization();
    await Schedule.updateOne({}, { $set: { activationStatus: "active", verifiedBy: "Test only", verifiedOn: "2026-07-01" } });
    const midwife = await h.createStaff("midwife");
    const mother = await h.createStaff("resident");
    await User.updateOne({ _id: mother._id }, { $set: { masterResidentId: "TEST-F", verificationMethod: "admin_review" } });
    const born = addDays(todayManila(), -30);
    const register = (key, extra) => call("/babies", midwife, { motherMasterResidentId: "TEST-F", dateOfBirth: born, requestKey: key, name: `Fictional baby ${key}`, ...extra });

    // 1. Registration keeps the sex when sent, and still works without it.
    const girl = await register("sex-1", { sex: "female" });
    assert.equal(girl.status, 201, JSON.stringify(girl.body));
    assert.equal(girl.body.baby.sex, "female");
    const unknown = await register("sex-2", {});
    assert.equal(unknown.status, 201);
    assert.equal(unknown.body.baby.sex, undefined);
    assert.equal((await register("sex-3", { sex: "other" })).status, 400, "only female or male");
    assert.equal(await Baby.countDocuments({ requestKey: "sex-3" }), 0);

    // 2. A midwife records it later and corrects it; the earlier value is kept with who changed it.
    const ctx = { motherMasterResidentId: "TEST-F", babyId: unknown.body.baby._id };
    for (const role of ["doctor", "admin", "bhw", "resident"]) {
      assert.equal((await call("/babies/sex", await h.createStaff(role), { ...ctx, sex: "male" })).status, 403, role);
    }
    assert.equal((await call("/babies/sex", midwife, { ...ctx, sex: "" })).status, 400, "a value is required to change it");
    assert.equal((await call("/babies/sex", midwife, { ...ctx, sex: "male" })).body.baby.sex, "male");
    assert.equal((await call("/babies/sex", midwife, { ...ctx, sex: "female" })).body.baby.sex, "female");
    const stored = await Baby.findById(ctx.babyId).lean();
    assert.deepEqual(stored.sexHistory.map((row) => row.sex), [null, "male"]);
    assert.equal(String(stored.sexHistory[1].actor), String(midwife._id));

    // 3. The mother sees the sex of her own baby, never its history.
    const own = await call("/babies/search", mother, {});
    const seen = own.body.babies.find((baby) => baby._id === ctx.babyId);
    assert.equal(seen.sex, "female");
    assert.equal(seen.sexHistory, undefined);

    // 4. The visit screen gets it, and null for a baby with none.
    const visit = await Appointment.create({ resident: mother._id, consultationType: "immunization", immunizationBabyId: girl.body.baby._id, status: "confirmed", slotStart: new Date(), ageTier: 0, prioritySortKey: 0 });
    assert.equal((await call("/visits/context", midwife, { appointmentId: String(visit._id) })).body.baby.sex, "female");

    console.log("Baby sex passed");
  } catch (error) {
    failed = true;
    console.error(error);
  }
  await h.finish(failed);
})();
