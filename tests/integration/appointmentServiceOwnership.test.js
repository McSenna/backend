"use strict";

// TC-58 (BUGS.md B-01): staff decline, assign and move only the services they run; admins act on all.
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");

const { check, tally } = createChecker();

const pendingVisit = (resident, consultationType) =>
  Appointment.create({ resident: resident._id, consultationType, status: "pending", ageTier: 4, prioritySortKey: 4, description: "Synthetic test reason." });

(async () => {
  const harness = await startHarness();
  const { request } = harness;
  try {
    const { user: resident } = await createUser("resident");
    const { token: doctor } = await createUser("doctor");
    const { token: midwife } = await createUser("midwife");
    const { token: admin } = await createUser("admin");
    const reject = (id, token) => request(`/appointments/${id}/reject`, { method: "PATCH", token, body: { reason: "Synthetic decline reason." } });

    const consult = await pendingVisit(resident, "consultation");
    const midwifeDecline = await reject(consult._id, midwife);
    check("midwife may not decline a consultation (403)", midwifeDecline.status === 403, `status ${midwifeDecline.status}`);
    check("the consultation stays pending", (await Appointment.findById(consult._id)).status === "pending");

    const bp = await pendingVisit(resident, "bp_checking");
    const doctorDecline = await reject(bp._id, doctor);
    check("doctor may not decline a BP visit (403)", doctorDecline.status === 403, `status ${doctorDecline.status}`);

    const prenatal = await pendingVisit(resident, "prenatal");
    const midwifeAssign = await request(`/appointments/${consult._id}/assign`, { method: "PATCH", token: midwife, body: { missionScheduleId: String(consult._id), categoryKey: "consultation", slotStart: new Date().toISOString() } });
    check("midwife may not assign a consultation (403)", midwifeAssign.status === 403, `status ${midwifeAssign.status}`);
    const doctorAssign = await request(`/appointments/${prenatal._id}/assign`, { method: "PATCH", token: doctor, body: { date: "2030-01-07", slotStart: "2030-01-07T09:00:00+08:00" } });
    check("doctor may not assign a prenatal visit (403)", doctorAssign.status === 403, `status ${doctorAssign.status}`);

    const doctorMove = await request(`/appointments/${bp._id}/reassign`, { method: "PATCH", token: doctor, body: { missionScheduleId: String(bp._id), categoryKey: "bp_checking", durationMinutes: 10, slotStart: new Date().toISOString() } });
    check("doctor may not move a BP visit (403)", doctorMove.status === 403, `status ${doctorMove.status}`);

    const ownDecline = await reject(consult._id, doctor);
    check("doctor declines their own service (200)", ownDecline.status === 200, `status ${ownDecline.status}`);
    const midwifeOwn = await reject(prenatal._id, midwife);
    check("midwife declines their own service (200)", midwifeOwn.status === 200, `status ${midwifeOwn.status}`);
    const adminDecline = await reject(bp._id, admin);
    check("admin declines any service (200)", adminDecline.status === 200, `status ${adminDecline.status}`);
  } catch (error) {
    check("suite ran without throwing", false, error.message);
  }
  await finish(harness, tally);
})();
