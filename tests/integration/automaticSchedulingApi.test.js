'use strict';
process.env.BREVO_API_KEY='';process.env.SMS_MODE='off';
const assert=require('node:assert/strict');
const {startHarness,createUser}=require('./helpers/appointmentHarness');
const Appointment=require('../../models/Appointment');
const Episode=require('../../models/CareEpisode');
(async()=>{
 const harness=await startHarness();
 try{
  await Promise.all([Appointment,Episode,require('../../models/BookingLock')].map(m=>m.init()));
  const resident=await createUser('resident');await require('../../models/User').updateOne({_id:resident.user._id},{$set:{preConsultationStatus:'completed'}});await createUser('midwife');await createUser('bhw');
  const call=(path,body,method='POST')=>harness.request(path,{token:resident.token,body,method});
  for(const service of ['consultation','general_checkup','bp_checking','prenatal','immunization']){
   for(const field of ['slotStart','slotEnd','appointmentDate','missionScheduleId','clinicalDueOn','assignedAt','scheduledProvider']){
    const refused=await call('/appointments',{consultationType:service,description:'Synthetic reason',[field]:null});
    assert.equal(refused.status,400,`${service}/${field}: ${JSON.stringify(refused.body)}`);
   }
   const options=await harness.request(`/appointments/booking-options?consultationType=${service}`,{token:resident.token});
   assert.equal(options.status,service==='immunization'?400:200);assert.equal(options.body.slots,undefined);assert.equal(options.body.day,undefined);
  }
  const booked=await call('/appointments',{consultationType:'prenatal',description:'Synthetic prenatal request',requestKey:'automatic-api-123'});
  assert.equal(booked.status,201,JSON.stringify(booked.body));assert.equal(booked.body.appointment.status,'confirmed');
  const row=booked.body.appointment;assert.equal(new Date(row.slotStart).getDay(),4);assert.equal(new Date(row.slotStart).getHours(),13);
  const replay=await call('/appointments',{consultationType:'prenatal',description:'Synthetic prenatal request',requestKey:'automatic-api-123'});
  assert.equal(replay.body.appointment._id,row._id);
  assert.equal((await call(`/appointments/${row._id}/reschedule`,{slotStart:new Date().toISOString()},'PATCH')).status,400);
  const moved=await call(`/appointments/${row._id}/reschedule`,{requestKey:'replacement-api-123'},'PATCH');
  assert.equal(moved.status,200,JSON.stringify(moved.body));
  assert.notEqual(new Date(moved.body.appointment.slotStart).toDateString(),new Date(row.slotStart).toDateString(),'the replacement is another day');assert.ok(new Date(moved.body.appointment.slotStart)>new Date(row.slotStart));
  const movedReplay=await call(`/appointments/${row._id}/reschedule`,{requestKey:'replacement-api-123'},'PATCH');
  assert.equal(movedReplay.body.appointment.slotStart,moved.body.appointment.slotStart);
  assert.equal((await call(`/appointments/${row._id}/cancel`,{},'PATCH')).status,200);
  const again=await call('/appointments',{consultationType:'prenatal',description:'Synthetic new request',requestKey:'automatic-api-456'});
  assert.equal(again.status,201,JSON.stringify(again.body));
  // Immunization is not a resident choice: its visits come from the vaccine schedule.
  const childDetails={consultationType:'immunization',childName:'Synthetic Child',childDateOfBirth:'2026-06-01'};
  const refused=await call('/appointments',{...childDetails,requestKey:'automatic-imm-child'});
  assert.equal(refused.status,400,JSON.stringify(refused.body));assert.match(refused.body.message,/not available/i);
  assert.equal(await Appointment.countDocuments({consultationType:'immunization'}),0);
  // A visit already on the books can still be moved and cancelled.
  const {dayStartOf}=require('../../services/immunization/weeklyCalendar');
  const plan=require('../../services/immunization/nextVisitPlan');
  const day=plan.nextImmunizationDay(require('../../services/immunization/calendar').todayManila(new Date(Date.now()+86400000)),plan.configuredImmunizationDays());
  const start=new Date(dayStartOf(day).getTime()+8*3600000);
  const booked_=await Appointment.create({resident:resident.user._id,consultationType:'immunization',childName:'Synthetic Child',childDateOfBirth:new Date('2026-06-01'),status:'confirmed',ageTier:1,prioritySortKey:1,slotStart:start,slotEnd:new Date(start.getTime()+600000),immunizationSlotKey:start.toISOString()});
  const later=await call(`/appointments/${booked_._id}/reschedule`,{requestKey:'replacement-imm-123'},'PATCH');
  assert.equal(later.status,200,JSON.stringify(later.body));
  assert.ok(new Date(later.body.appointment.slotStart).toDateString()!==start.toDateString(),'the replacement is another day');
  assert.equal((await call(`/appointments/${booked_._id}/cancel`,{},'PATCH')).status,200);
  const own=await harness.request('/appointments/me',{token:resident.token});
  assert.equal(own.status,200);assert.ok(own.body.appointments.every((entry)=>entry.automationActiveKey===undefined));
  assert.equal((await harness.request('/care-episodes',{token:resident.token})).status,403);
  console.log('Automatic scheduling API permission, tamper, replay and replacement checks passed');
 }finally{await harness.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
