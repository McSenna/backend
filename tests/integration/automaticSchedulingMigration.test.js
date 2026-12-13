'use strict';
process.env.TZ='Asia/Manila';
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const {MongoMemoryReplSet}=require('mongodb-memory-server');
const Appointment=require('../../models/Appointment');
const {migrateAutomaticScheduling}=require('../../services/automaticScheduling/migration');
(async()=>{
 const db=await MongoMemoryReplSet.create({replSet:{count:1}});
 try{
  await mongoose.connect(db.getUri());await Appointment.init();
  const resident=new mongoose.Types.ObjectId(),now=new Date('2026-12-10T10:00:00+08:00');
  const base={resident,consultationType:'prenatal',ageTier:4,prioritySortKey:4,status:'confirmed',slotStart:new Date('2026-12-16T08:00:00+08:00'),slotEnd:new Date('2026-12-16T08:20:00+08:00')};
  const old=await Appointment.create(base),done=await Appointment.create({...base,status:'completed'});
  const before=(await Appointment.findById(done._id)).toObject();
  assert.equal((await migrateAutomaticScheduling({now})).incompatiblePrenatal,1);
  assert.equal((await Appointment.findById(old._id)).status,'confirmed','dry run writes nothing');
  assert.equal((await migrateAutomaticScheduling({now,apply:true})).changed,1);
  const moved=await Appointment.findById(old._id);assert.equal(moved.status,'pending');assert.equal(moved.slotStart,null);assert.equal(moved.clinicalDueOn,'2026-12-16');assert.equal(moved.schedulingHistory[0].fromStart.getTime(),base.slotStart.getTime());
  assert.deepEqual((await Appointment.findById(done._id)).toObject(),before,'completed rows remain byte-for-byte unchanged');
  assert.equal((await migrateAutomaticScheduling({now,apply:true})).changed,0,'migration retry is idempotent');
  console.log('Automatic scheduling migration checks passed');
 }finally{await mongoose.disconnect();await db.stop();}
})().catch(error=>{console.error(error);process.exitCode=1;});
