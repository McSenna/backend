"use strict";

// National holidays from the public feed, end to end: the sync adds and keeps
// them in line, they block booking like staff holidays, a wrong one can be
// hidden (and stays hidden through later syncs) or shown again, and they
// cannot be edited. The feed is a fake: tests never call the real service.

const { createChecker, startHarness, createUser, upcomingDateKey, localAt, finish } = require("./helpers/appointmentHarness");
const Holiday = require("../../models/Holiday");
const { syncYear, syncNationalHolidays } = require("../../services/holiday/nationalHolidaySync");

const ENV_KEY = "RESIDENT_WEB_ACCESS_ADMIN_ID";
const iso = (date) => new Date(date).toISOString();
let keyCount = 0;
const newKey = () => `national-key-${(keyCount += 1)}`;
const dayAfter = (key, days) => {
  const date = new Date(`${key}T12:00:00+08:00`);
  date.setDate(date.getDate() + days);
  return iso(date).slice(0, 10);
};
const entry = (date, name) => ({ date, localName: name, name, countryCode: "PH", global: true, types: ["Public"] });

const run = async ({ request }, check) => {
  const doctor = await createUser("doctor");
  const admin = await createUser("admin");
  const kape = await createUser("admin");
  process.env[ENV_KEY] = String(kape.user._id);
  const resident = await createUser("resident");
  const other = await createUser("resident");

  // Fictional feed days next week. WED plays the wrong date the feed adds.
  const MON = upcomingDateKey(1, 1);
  const TUE = dayAfter(MON, 1);
  const WED = dayAfter(MON, 2);
  const year = Number(MON.slice(0, 4));
  const yearOf = (key) => Number(key.slice(0, 4));
  let feed = [entry(MON, "Test national day"), entry(WED, "Wrong feed day")].filter((row) => yearOf(row.date) === year);
  const fetcher = async () => feed;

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
  const list = (who) => request("/holidays", { token: who.token });

  console.log("\nThe sync adds the feed's days");
  const early = await book(other, bp(WED, "09:00"));
  check("a visit booked before the sync", early.status === 201, `${early.status} ${early.body.message}`);
  const first = await syncYear(year, { fetcher });
  check("the sync stores each feed day", first.holidays === feed.length && (await Holiday.countDocuments({ source: "national" })) === feed.length, JSON.stringify(first));
  const again = await syncYear(year, { fetcher });
  check("running it again adds nothing", again.removed === 0 && (await Holiday.countDocuments({ source: "national" })) === feed.length);
  const kept = await request("/appointments/me", { token: other.token });
  check("the visit booked before the sync is kept", kept.body.appointments.some((row) => String(row._id) === String(early.body.appointment._id) && row.status === "confirmed"));

  console.log("\nNational days block booking like staff holidays");
  const blocked = await book(resident, bp(MON, "09:00"));
  check("booking on a national day is refused with its name", blocked.status === 409 && blocked.body.code === "HOLIDAY_CLOSED" && /Test national day/.test(blocked.body.message), `${blocked.status} ${blocked.body.message}`);
  const day = (await require("../../services/regularSchedule/availability").listRegularOptions("bp_checking",{date:MON})).day;
  check("the calendar shows it as a holiday", day.status === "holiday" && day.holidayName === "Test national day");
  check("the next day is open", (await book(resident, bp(TUE, "09:00"))).status === 201);

  console.log("\nNo one edits a national day; the designated admin can hide a wrong one");
  const wrong = await Holiday.findOne({ startDate: WED, source: "national" }).lean();
  const edit = await request(`/holidays/${wrong._id}`, { method: "PATCH", token: kape.token, body: { name: "x", startDate: WED } });
  check("editing a national day is refused", edit.status === 409 && edit.body.code === "HOLIDAY_NATIONAL_LOCKED", `${edit.status} ${edit.body.code}`);
  const residentHide = await request(`/holidays/${wrong._id}`, { method: "DELETE", token: resident.token });
  check("a resident cannot hide it", residentHide.status === 403);
  const doctorHide = await request(`/holidays/${wrong._id}`, { method: "DELETE", token: doctor.token });
  check("a doctor cannot hide it", doctorHide.status === 403);
  const adminHide = await request(`/holidays/${wrong._id}`, { method: "DELETE", token: admin.token });
  check("another admin cannot hide it", adminHide.status === 403 && adminHide.body.code === "HOLIDAY_ADMIN_REQUIRED");
  const hide = await request(`/holidays/${wrong._id}`, { method: "DELETE", token: kape.token });
  check("the designated admin hides it", hide.status === 200 && hide.body.hidden === true, `${hide.status} ${hide.body.message}`);
  check("it is hidden, not deleted", (await Holiday.findById(wrong._id).lean())?.hidden === true);
  const third = await createUser("resident");
  check("the hidden day books again", (await book(third, bp(WED, "10:00"))).status === 201);
  check("residents no longer see it", !(await list(resident)).body.holidays.some((row) => row._id === String(wrong._id)));
  check("other staff no longer see it", !(await list(doctor)).body.holidays.some((row) => row._id === String(wrong._id)) && !(await list(admin)).body.holidays.some((row) => row._id === String(wrong._id)));
  const staffList = (await list(kape)).body.holidays;
  check("the designated admin still sees it, marked hidden", staffList.some((row) => row._id === String(wrong._id) && row.hidden === true && row.source === "national"));
  await syncYear(year, { fetcher });
  check("the next sync leaves it hidden", (await Holiday.findById(wrong._id).lean())?.hidden === true);

  console.log("\nA staff holiday may cover a national day");
  const around = await request("/holidays", { method: "POST", token: kape.token, body: { name: "Long weekend", startDate: dayAfter(MON, -2), endDate: MON } });
  check("a staff range over a national day is accepted", around.status === 201, `${around.status} ${around.body.message}`);

  console.log("\nShowing it again");
  const restore = await request(`/holidays/${wrong._id}/restore`, { method: "POST", token: kape.token });
  check("the designated admin shows it again and hears what is booked there", restore.status === 200 && restore.body.holiday.hidden === false && restore.body.existing.appointments === 2, JSON.stringify(restore.body.existing));
  const fourth = await createUser("resident");
  check("it blocks booking again", (await book(fourth, bp(WED, "11:00"))).body.code === "HOLIDAY_CLOSED");
  const manual = await Holiday.findOne({ source: { $ne: "national" } }).lean();
  const restoreManual = await request(`/holidays/${manual._id}/restore`, { method: "POST", token: kape.token });
  check("a staff holiday has nothing to restore", restoreManual.status === 409);

  console.log("\nThe feed changes or fails");
  feed = feed.filter((row) => row.date !== WED);
  const shrunk = await syncYear(year, { fetcher });
  check("a day the feed dropped is removed", shrunk.removed === 1 && !(await Holiday.exists({ startDate: WED, source: "national" })));
  const before = await Holiday.countDocuments();
  const failing = await syncNationalHolidays({ fetcher: async () => { throw new Error("offline"); } });
  check("a failed fetch reports failure and changes nothing", failing.every((row) => row.failed) && (await Holiday.countDocuments()) === before);
  const broken = await syncNationalHolidays({ fetcher: async () => ({ message: "rate limited" }) });
  check("a malformed answer changes nothing", broken.every((row) => row.failed) && (await Holiday.countDocuments()) === before);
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
