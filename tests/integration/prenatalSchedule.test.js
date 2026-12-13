"use strict";
// The supplied facility prenatal session is Thursday 13:00–17:00.
const assert=require('node:assert/strict');
const {startHarness,createUser,upcomingDateKey}=require('./helpers/appointmentHarness');
const User=require('../../models/User');
const Appointment=require('../../models/Appointment');
(async()=>{
 const h=await startHarness();
 try{
  const midwife=await createUser('midwife'),doctor=await createUser('doctor');
  const residents=await Promise.all(Array.from({length:14},()=>createUser('resident')));
  await User.updateMany({role:'resident'},{$set:{preConsultationStatus:'completed'}});
  const ask=(r,extra={})=>h.request('/appointments',{method:'POST',token:r.token,body:{consultationType:'prenatal',description:'Synthetic prenatal visit',requestKey:`prenatal-${r.user._id}`,...extra}});
  const forbidden=await ask(residents[0],{appointmentDate:upcomingDateKey(4)});assert.equal(forbidden.status,400);
  const bookings=await Promise.all(residents.map(r=>ask(r)));
  assert.ok(bookings.every(r=>r.status===201));
  const starts=bookings.map(r=>new Date(r.body.appointment.slotStart));
  assert.equal(new Set(starts.map(t=>+t)).size,14);
  for(const response of bookings){
   const row=response.body.appointment,start=new Date(row.slotStart),end=new Date(row.slotEnd);
   assert.equal(start.getDay(),4);assert.ok(start.getHours()>=13 && end.getHours()<=17);assert.equal(end-start,1200000);assert.equal(row.missionSchedule,null);
  }
  const queue=(await h.request('/appointments?status=confirmed',{token:midwife.token})).body.appointments;
  assert.equal(queue.filter(r=>r.consultationType==='prenatal').length,14);
  const doctorQueue=(await h.request('/appointments?status=confirmed',{token:doctor.token})).body.appointments;assert.equal(doctorQueue.length,0);
  const first=bookings[0].body.appointment;
  const moved=await h.request(`/appointments/${first._id}/reschedule`,{method:'PATCH',token:residents[0].token,body:{requestKey:'prenatal-replacement'}});
  assert.equal(moved.status,200);assert.equal(new Date(moved.body.appointment.slotStart).getDay(),4);
  const mission=await h.request('/mission-schedule',{method:'POST',token:doctor.token,body:{date:upcomingDateKey(4,3),categories:[{categoryKey:'prenatal',durationMinutes:20}]}});assert.equal(mission.status,400);
  console.log('Prenatal Thursday afternoon assignment, capacity, role scope and replacement passed');
 }finally{await h.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
