"use strict";
// Resident requests, replacement assignment and capacity on the existing BP calendar.
const assert=require('node:assert/strict');
const {startHarness,createUser}=require('./helpers/appointmentHarness');
const Appointment=require('../../models/Appointment');
const User=require('../../models/User');
const {positionStarts,startOfDay,dayKeyOf}=require('../../services/immunization/weeklyCalendar');
(async()=>{
 const h=await startHarness();
 try{
  await Appointment.init();await createUser('bhw');
  const residents=await Promise.all(Array.from({length:9},()=>createUser('resident')));
  await User.updateMany({role:'resident'},{$set:{preConsultationStatus:'completed'}});
  const ask=(who,key)=>h.request('/appointments',{method:'POST',token:who.token,body:{consultationType:'bp_checking',description:'Synthetic monitoring request',requestKey:key}});
  const opts=await h.request('/appointments/booking-options?consultationType=bp_checking',{token:residents[0].token});
  assert.equal(opts.body.scheduling,'automatic');assert.equal(opts.body.day,undefined);
  const bookings=await Promise.all(residents.map((r,i)=>ask(r,`automatic-bp-${i}`)));
  assert.ok(bookings.every(r=>r.status===201),JSON.stringify(bookings.map(r=>[r.status,r.body.message])));
  const rows=await Appointment.find({status:'confirmed'}).lean();assert.equal(rows.length,9);
  assert.equal(new Set(rows.map(row=>row.slotStart.toISOString())).size,9,'simultaneous requests never overbook');
  for(const row of rows){
   assert.equal(row.missionSchedule,null);assert.equal(row.slotEnd-row.slotStart,600000);
   assert.ok(positionStarts('bp_checking',startOfDay(row.slotStart)).some(t=>+t===+row.slotStart));
   assert.equal(row.immunizationSlotKey,`bp_checking:${row.slotStart.toISOString()}`);
   assert.ok(row.slotStart>new Date());assert.ok(row.scheduledProvider);
  }
  const original=bookings[0].body.appointment;
  assert.equal((await ask(residents[0],'automatic-bp-0')).body.appointment._id,original._id);
  assert.equal((await ask(residents[0],'automatic-bp-second')).status,409);
  const tamper=await h.request(`/appointments/${original._id}/reschedule`,{method:'PATCH',token:residents[0].token,body:{slotStart:new Date().toISOString()}});assert.equal(tamper.status,400);
  const moved=await h.request(`/appointments/${original._id}/reschedule`,{method:'PATCH',token:residents[0].token,body:{requestKey:'automatic-bp-replacement'}});
  assert.equal(moved.status,200,JSON.stringify(moved.body));assert.ok(new Date(moved.body.appointment.slotStart)>new Date(original.slotStart));
  assert.equal(moved.body.appointment.clinicalDueOn,original.clinicalDueOn);
  await User.updateMany({role:'bhw'},{$set:{status:'deactivated'}});
  const pendingResident=await createUser('resident');await User.updateOne({_id:pendingResident.user._id},{$set:{preConsultationStatus:'completed'}});
  const pending=await ask(pendingResident,'automatic-bp-no-provider');assert.equal(pending.body.appointment.status,'pending');assert.match(pending.body.appointment.schedulingIssue,/provider/);
  await createUser('bhw');await require('../../services/automaticScheduling/worker').runAutomaticScheduling();
  const recovered=await Appointment.findById(pending.body.appointment._id);assert.equal(recovered.status,'confirmed');assert.ok(recovered.slotStart);
  console.log('BP automatic request, retry, replacement, capacity and pending recovery passed');
 }finally{await h.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
