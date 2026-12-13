"use strict";

// Holiday management and booking prevention, end to end over HTTP: who may
// manage holidays (the designated administrator only), how they show on the calendar, and that no booking path
// (resident booking, reschedule, staff placement, the mission queue, new
// missions) can land on one. Existing appointments are kept and counted.

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Appointment = require("../../models/Appointment");
const Holiday = require("../../models/Holiday");
const SystemLog = require("../../models/SystemLog");

const ENV_KEY = "RESIDENT_WEB_ACCESS_ADMIN_ID";
const iso = (date) => new Date(date).toISOString();
const GENERAL = { categoryKey: "general_checkup", durationMinutes: 20 };
let keyCount = 0;
const newKey = () => `holiday-key-${(keyCount += 1)}`;
const dayAfter = (key, days) => {
  const date = new Date(`${key}T12:00:00+08:00`);
  date.setDate(date.getDate() + days);
  return iso(date).slice(0, 10);
};

const run = async ({ request }, check) => {
  const doctor = await createUser("doctor");
  const admin = await createUser("admin");
  // The designated administrator (Kape in production): the only account that manages holidays.
  const kape = await createUser("admin");
  process.env[ENV_KEY] = String(kape.user._id);
  const midwife = await createUser("midwife");
  const bhw = await createUser("bhw");
  const alice = await createUser("resident");
  const bea = await createUser("resident");
  const cara = await createUser("resident", "1980-05-05");

  // Fictional closure: next week's Monday and Tuesday. Wednesday is open again.
  // Every date counts from one Monday, so their order never depends on today's weekday.
  const MON = upcomingDateKey(1, 1);
  const TUE = dayAfter(MON, 1);
  const WED = dayAfter(MON, 2);
  const FRI = dayAfter(MON, 4);

  const addHoliday = (who, body) => request("/holidays", { method: "POST", token: who.token, body });
  const bp = (appointmentDate, time) => ({
    consultationType: "bp_checking",
    description: "Monthly reading",
    appointmentDate,
    slotStart: iso(localAt(appointmentDate, time)),
    requestKey: newKey(),
  });
  const calendarBook=async(who,body)=>{
    try{
      const {appointment}=await require('../../services/regularSchedule/booking').commitRegularBooking({resident:who.user,requestKey:body.requestKey,now:new Date(),request:{categoryKey:body.consultationType,description:body.description,dayStart:require('../../services/immunization/weeklyCalendar').dayStartOf(body.appointmentDate),slotStartDate:new Date(body.slotStart)}});
      return {status:201,body:{appointment}};
    }catch(error){return {status:error.statusCode ?? 500,body:{message:error.message,code:error.code}};}
  };
  const book=(who,body)=>body.consultationType==='general_checkup'?request('/appointments',{method:'POST',token:who.token,body}):calendarBook(who,body);
  const options=async(who,query)=>({body:await require('../../services/regularSchedule/availability').listRegularOptions('bp_checking',Object.fromEntries(new URLSearchParams(query.replace(/^&/,''))))});

  console.log("\nAn appointment booked before the holiday exists");
  const early = await book(alice, bp(TUE, "09:00"));
  check("a BP visit is booked on the future holiday date", early.status === 201, `${early.status} ${early.body.message}`);

  console.log("\nOnly the designated administrator manages holidays");
  for (const [label, who] of [["a resident", alice], ["a midwife", midwife], ["a BHW", bhw], ["a doctor", doctor], ["another admin", admin]]) {
    const refused = await addHoliday(who, { name: "Test closure", startDate: MON });
    check(`${label} cannot add a holiday`, refused.status === 403, `${refused.status}`);
  }
  check("an admin refusal names the rule", (await addHoliday(admin, { name: "Test closure", startDate: MON })).body.code === "HOLIDAY_ADMIN_REQUIRED");
  check("refused admin attempts are audited", (await SystemLog.countDocuments({ action: "HOLIDAY_ADMIN_DENIED" })) === 2);
  check("refused attempts store nothing", (await Holiday.countDocuments()) === 0);

  const created = await addHoliday(kape, { name: "Town fiesta", startDate: MON, endDate: TUE });
  check("the designated admin adds a two-day holiday", created.status === 201 && created.body.holiday?.startDate === MON && created.body.holiday?.endDate === TUE, `${created.status} ${created.body.message}`);
  check("the reply counts the appointment already on those dates", created.body.existing?.appointments === 1, JSON.stringify(created.body.existing));
  const kept = await Appointment.findById(early.body.appointment._id).lean();
  check("that appointment keeps its status and time", kept.status === "confirmed" && iso(kept.slotStart) === iso(localAt(TUE, "09:00")));
  const holidayId = created.body.holiday._id;
  const logged = await SystemLog.findOne({ resource: "Holiday", resourceId: holidayId }).lean();
  check("the change is audited", logged?.action === "SCHEDULE_CREATED");

  const overlap = await addHoliday(kape, { name: "Overlap", startDate: TUE, endDate: WED });
  check("an overlapping holiday is refused and names the other one", overlap.status === 409 && overlap.body.code === "HOLIDAY_OVERLAP" && /Town fiesta/.test(overlap.body.message), `${overlap.status} ${overlap.body.message}`);
  const reversed = await addHoliday(kape, { name: "Backwards", startDate: FRI, endDate: WED });
  check("an end date before the start is refused", reversed.status === 400);
  const fri = await addHoliday(kape, { name: "Admin test day", startDate: FRI });
  check("the designated admin adds a single-day holiday", fri.status === 201 && fri.body.holiday.endDate === FRI);

  const listed = await request("/holidays", { token: alice.token });
  check("residents can read the holiday list", listed.status === 200 && listed.body.holidays.length === 2 && listed.body.holidays[0].name === "Town fiesta");
  check("the list holds no staff identities", !("createdBy" in listed.body.holidays[0]));

  console.log("\nThe calendar shows the holiday and why");
  const month = (await options(bea, `&date=${TUE}`)).body;
  const tuesday = month.day;
  check("the chosen holiday day is closed with its name", tuesday.status === "holiday" && tuesday.holidayName === "Town fiesta" && tuesday.slots.length === 0, JSON.stringify(tuesday).slice(0, 200));
  check("the response names the month's holidays", month.holidays.some((holiday) => holiday.name === "Town fiesta" && holiday.startDate === MON && holiday.endDate === TUE));
  check("the day after the range is open", (await options(bea, `&date=${WED}`)).body.day.status === "open");

  console.log("\nBooking on a holiday is refused on the server");
  const onStart = await book(bea, bp(MON, "08:00"));
  check("the first day of the range is refused with a clear reason", onStart.status === 409 && onStart.body.code === "HOLIDAY_CLOSED" && /closed on .* for Town fiesta/.test(onStart.body.message), `${onStart.status} ${onStart.body.message}`);
  const onEnd = await book(bea, bp(TUE, "15:50"));
  check("the last slot of the last day is refused", onEnd.status === 409 && onEnd.body.code === "HOLIDAY_CLOSED");
  const after = await book(bea, bp(WED, "08:00"));
  check("the first slot after the range books", after.status === 201, `${after.status} ${after.body.message}`);
  const prenatal = await book(cara, { ...bp(TUE, "09:00"), consultationType: "prenatal" });
  check("prenatal is refused on the holiday too", prenatal.status === 409 && prenatal.body.code === "HOLIDAY_CLOSED", `${prenatal.status} ${prenatal.body.message}`);

  const move = await request(`/appointments/${after.body.appointment._id}/reschedule`, {
    method: "PATCH",
    token: admin.token,
    body: { appointmentDate: MON, slotStart: iso(localAt(MON, "10:00")) },
  });
  check("rescheduling onto the holiday is refused", move.status === 409 && move.body.code === "HOLIDAY_CLOSED", `${move.status} ${move.body.message}`);
  check("the refused move keeps the old time", iso((await Appointment.findById(after.body.appointment._id).lean()).slotStart) === iso(localAt(WED, "08:00")));

  console.log("\nStaff placement and missions");
  const THU = upcomingDateKey(4);
  const THU_NEXT = upcomingDateKey(4, 1);
  await addHoliday(kape, { name: "Clinic closure", startDate: THU });
  const pending = await Appointment.create({ resident: alice.user._id, consultationType: "immunization", ageTier: 0, prioritySortKey: 0, status: "pending" });
  const named = await request(`/appointments/${pending._id}/assign`, { method: "PATCH", token: midwife.token, body: { appointmentDate: THU } });
  check("staff cannot place a visit on a named holiday", named.status === 409 && named.body.code === "HOLIDAY_CLOSED", `${named.status} ${named.body.message}`);
  const placed = await request(`/appointments/${pending._id}/assign`, { method: "PATCH", token: midwife.token, body: {} });
  const placedKey = placed.body.appointment?.slotStart ? iso(placed.body.appointment.slotStart) : null;
  check("automatic placement skips the holiday Thursday", placed.status === 200 && placedKey === iso(localAt(THU_NEXT, "08:00")), `${placed.status} ${placedKey}`);

  const onHoliday = await request("/mission-schedule", { method: "POST", token: doctor.token, body: { date: MON, categories: [GENERAL] } });
  check("a mission cannot be created on a holiday", onHoliday.status === 409 && onHoliday.body.code === "HOLIDAY_CLOSED", `${onHoliday.status} ${onHoliday.body.message}`);
  const SAT = dayAfter(MON, 5);
  const mission = await request("/mission-schedule", { method: "POST", token: doctor.token, body: { date: SAT, categories: [GENERAL] } });
  check("a mission on an ordinary day is created", mission.status === 201, `${mission.status} ${mission.body.message}`);
  await addHoliday(kape, { name: "Late closure", startDate: SAT });
  await require("../../models/User").updateOne({_id:cara.user._id},{$set:{preConsultationStatus:"completed"}});
  const queued = await book(cara, { consultationType: "general_checkup", description: "Check-up", requestKey: newKey() });
  const stillWaiting = await Appointment.findById(queued.body.appointment?._id).lean();
  check("the queue does not place a request on a mission that became a holiday", queued.status === 201 && stillWaiting?.status === "pending", `${queued.status} ${stillWaiting?.status}`);
  const slots = await request(`/mission-schedule/${mission.body.missionSchedule._id}/available-slots?categoryKey=general_checkup`, { token: doctor.token });
  check("staff get the holiday reason instead of slots", slots.status === 409 && slots.body.code === "HOLIDAY_CLOSED");

  console.log("\nEditing and removing");
  const edited = await request(`/holidays/${holidayId}`, { method: "PATCH", token: kape.token, body: { name: "Town fiesta", startDate: MON, endDate: MON } });
  check("the designated admin shortens the range to one day", edited.status === 200 && edited.body.holiday.endDate === MON, `${edited.status} ${edited.body.message}`);
  check("Tuesday reopens", (await options(bea, `&date=${TUE}`)).body.day.status === "open");
  const residentEdit = await request(`/holidays/${holidayId}`, { method: "PATCH", token: alice.token, body: { name: "x", startDate: MON } });
  check("a resident cannot edit a holiday", residentEdit.status === 403);
  const residentDelete = await request(`/holidays/${holidayId}`, { method: "DELETE", token: alice.token });
  check("a resident cannot remove a holiday", residentDelete.status === 403);
  const doctorDelete = await request(`/holidays/${holidayId}`, { method: "DELETE", token: doctor.token });
  check("a doctor cannot remove a holiday", doctorDelete.status === 403);
  const removed = await request(`/holidays/${holidayId}`, { method: "DELETE", token: kape.token });
  check("the designated admin removes it", removed.status === 200 && (await Holiday.countDocuments({ _id: holidayId })) === 0);
  const dee = await createUser("resident");
  check("Monday books again", (await book(dee, bp(MON, "08:00"))).status === 201);
  const gone = await request(`/holidays/${holidayId}`, { method: "DELETE", token: kape.token });
  check("removing it twice says it no longer exists", gone.status === 404 && gone.body.code === "HOLIDAY_NOT_FOUND");
};

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  try {
    await run(harness, check);
  } catch (error) {
    check("suite ran without an unexpected error", false, error?.stack);
  }
  delete process.env[ENV_KEY];
  await finish(harness, tally);
})();
