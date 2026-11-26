'use strict';
// A completed visit's record shows what the schedule asked for on the visit date, kept apart
// from what was given, and a midwife can record a dose given at that visit afterwards.
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const h = require('./helpers/medicalRecordHarness');

// Completion is limited to the Thursday session (immunizationVisitRules covers that rule).
require('../../services/immunization/completionWindow').clock.now = () => new Date('2026-11-26T09:00:00+08:00');

const call = (path,user,body) => h.request(`/immunization${path}`,{method:'POST',headers:user.role === 'resident' ? h.asResident(user) : h.as(user),body});
const ok = (result,label) => assert.ok(result.status < 300,`${label}: ${result.status} ${JSON.stringify(result.body).slice(0,200)}`);
const statusOf = (body,key) => body.atVisit.doses.find(row => row.key === key);

(async () => {
  let failed = false;
  try {
    await h.setupWithFixtures();
    const User = require('../../models/User');
    const Baby = require('../../models/Baby');
    const Dose = require('../../models/ImmunizationDose');
    const Schedule = require('../../models/VaccineSchedule');
    const MedicalRecord = require('../../models/MedicalRecord');
    const Appointment = require('../../models/Appointment');
    const {todayManila,addDays} = require('../../services/immunization/calendar');
    const midwife = await h.createStaff('midwife');
    const mother = await h.createStaff('resident');
    await User.updateOne({_id:mother._id},{$set:{masterResidentId:'TEST-F',verificationMethod:'admin_review',status:'active',verified:true}});

    // Relative to today, so the 14-week dose is due today but was not yet due at the 10-week visit.
    const today = todayManila();
    const birth = addDays(today,-120);
    const visitDay = addDays(birth,70);
    const baby = (await call('/babies',midwife,{motherMasterResidentId:'TEST-F',dateOfBirth:birth,requestKey:'at-visit-baby'})).body.baby;
    await Schedule.updateOne({version:baby.scheduleVersion},{$set:{activationStatus:'active'}});
    const context = {motherMasterResidentId:'TEST-F',babyId:baby._id};
    const give = (doseKey,administeredOn,user = midwife) => call('/administrations',user,{...context,doseKey,administeredOn});

    // Earlier history, then the dose given at the visit.
    ok(await give('bcg-1',birth),'birth BCG');
    ok(await give('penta-1',addDays(birth,42)),'6-week Penta');
    ok(await give('penta-2',visitDay),'Penta at the visit');
    const appointment = await Appointment.create({resident:mother._id,consultationType:'immunization',status:'confirmed',slotStart:new Date(`${visitDay}T00:00:00Z`),ageTier:0,prioritySortKey:0});
    const done = await call('/visits/complete',midwife,{...context,appointmentId:String(appointment._id)});
    assert.equal(done.status,200,JSON.stringify(done.body));
    const recordId = String(done.body.medicalRecord._id);
    // A dose given after the visit was still outstanding at the visit.
    ok(await give('pcv-1',today),'PCV given after the visit');

    const read = async (user = midwife) => {
      const result = await call('/visits/doses',user,{recordId});
      assert.equal(result.status,200,JSON.stringify(result.body));
      return result.body;
    };
    const first = await read();
    assert.equal(first.visitDay,visitDay);
    assert.equal(first.atVisit.age.weeks,10,'age comes from the birth date and the visit date');
    assert.equal(first.atVisit.doses.length,first.checklist.doses.length,'every scheduled dose has a status at the visit');
    assert.deepEqual(statusOf(first,'bcg-1'),{key:'bcg-1',status:'Administered',eligible:true},'given before the visit');
    assert.equal(statusOf(first,'penta-2').status,'Administered','given at the visit');
    assert.deepEqual(statusOf(first,'opv-1'),{key:'opv-1',status:'Overdue',eligible:true},'6-week dose past its window at a 10-week visit');
    assert.deepEqual(statusOf(first,'opv-2'),{key:'opv-2',status:'Due',eligible:true},'10-week dose due at a 10-week visit');
    assert.deepEqual(statusOf(first,'opv-3'),{key:'opv-3',status:'Upcoming',eligible:false},'14-week dose not yet due at the visit');
    assert.equal(first.checklist.doses.find(row => row.key === 'opv-3').eligible,true,'although the baby is old enough for it today');
    assert.equal(statusOf(first,'pcv-1').status,'Overdue','a dose given after the visit is not shown as given at it');
    assert.equal(first.checklist.doses.find(row => row.key === 'opv-2').status,'Overdue','statuses at the visit differ from today\'s checklist');
    assert.deepEqual(first.visitDoseKeys,['penta-2']);

    // A draft is not a dose given, for the midwife or the mother.
    ok(await call('/drafts',midwife,{...context,doseKey:'pcv-2',administeredOn:visitDay,expectedRevision:null}),'draft at the visit');
    assert.equal(statusOf(await read(),'pcv-2').status,'Due','a draft stays due');
    const byMother = await read(mother);
    assert.equal(statusOf(byMother,'pcv-2').status,'Due','the mother sees it due too');
    assert.equal(statusOf(byMother,'opv-1').status,'Overdue','the mother reads the same statuses');
    assert.equal(byMother.atVisit.age.weeks,10);

    // Recording a dose given at the visit links it to the visit and to the baby's record.
    const program = async () => MedicalRecord.findOne({immunizationBabyId:baby._id}).lean();
    const before = (await program()).immunizationProgress.administered;
    const recorded = await give('opv-2',visitDay);
    assert.equal(recorded.status,201,JSON.stringify(recorded.body));
    const after = await read();
    assert.deepEqual([...after.visitDoseKeys].sort(),['opv-2','penta-2'],'the new dose belongs to the visit');
    assert.equal(statusOf(after,'opv-2').status,'Administered');
    assert.equal((await program()).immunizationProgress.administered,before + 1,'the baby\'s medical record counts it');
    const stored = await Dose.find({babyId:baby._id,doseKey:'opv-2'}).lean();
    assert.equal(stored.length,1);
    assert.equal(stored[0].administeredOn,visitDay);
    assert.equal(stored[0].history.at(-1).action,'administered','the save is audited');

    // The same dose cannot be recorded twice, and the first record is unchanged.
    const again = await give('opv-2',visitDay);
    assert.equal(again.status,409,'a second record of the same dose is refused');
    assert.match(again.body.message,/already administered/);
    assert.equal(await Dose.countDocuments({babyId:baby._id,doseKey:'opv-2'}),1);
    assert.equal((await Dose.findOne({babyId:baby._id,doseKey:'opv-2'}).lean()).revision,stored[0].revision,'the refused save changes nothing');

    // The baby was too young at the visit for the 14-week dose, even though it is due today.
    const tooYoung = await give('opv-3',visitDay);
    assert.equal(tooYoung.status,409,JSON.stringify(tooYoung.body));
    assert.equal(tooYoung.body.code,'DOSE_AGE_NOT_REACHED');
    assert.equal(await Dose.countDocuments({babyId:baby._id,doseKey:'opv-3'}),0,'nothing is written');

    // Only a midwife records a dose.
    for (const role of ['doctor','admin','bhw']) {
      const staff = await h.createStaff(role);
      assert.equal((await give('opv-1',visitDay,staff)).status,403,`${role} cannot record a dose`);
    }
    assert.equal((await give('opv-1',visitDay,mother)).status,403,'a mother cannot record a dose');
    assert.equal(await Dose.countDocuments({babyId:baby._id,doseKey:'opv-1'}),0);

    // Earlier history is untouched by everything above.
    const history = await Dose.find({babyId:baby._id,doseKey:{$in:['bcg-1','penta-1']}}).sort({doseKey:1}).lean();
    assert.deepEqual(history.map(row => [row.doseKey,row.state,row.administeredOn]),[['bcg-1','administered',birth],['penta-1','administered',addDays(birth,42)]]);

    // An unverified schedule gives no due or overdue claim, but the age rule still holds.
    await Schedule.updateOne({version:baby.scheduleVersion},{$set:{activationStatus:'pending_verification'}});
    const unverified = await read();
    assert.deepEqual(statusOf(unverified,'opv-1'),{key:'opv-1',status:'Requires review',eligible:true});
    assert.equal(statusOf(unverified,'opv-3').eligible,false);
    assert.equal(statusOf(unverified,'opv-2').status,'Administered','a given dose stays given');
    await Schedule.updateOne({version:baby.scheduleVersion},{$set:{activationStatus:'active'}});

    // A visit dated before the birth date has no age, and nothing is offered as due.
    const early = await Appointment.create({resident:mother._id,consultationType:'immunization',status:'completed',slotStart:new Date(`${addDays(birth,-10)}T00:00:00Z`),ageTier:0,prioritySortKey:0});
    const earlyRecord = await MedicalRecord.create({resident:mother._id,appointment:early._id,provider:midwife._id,providerRole:'midwife',serviceType:'immunization',assessment:'Early',serviceDetails:{ledgerSummary:true},completedAt:new Date()});
    await Baby.updateOne({_id:baby._id},{$push:{completedVisits:{appointmentId:early._id,recordId:earlyRecord._id}}});
    const impossible = await call('/visits/doses',midwife,{recordId:String(earlyRecord._id)});
    assert.equal(impossible.status,200,JSON.stringify(impossible.body));
    assert.equal(impossible.body.atVisit.age,null);
    assert.ok(impossible.body.atVisit.doses.every(row => !row.eligible || row.status === 'Administered'),'no dose is age-appropriate before birth');
    console.log('Immunization doses at a completed visit passed');
  } catch (error) {
    failed = true;
    console.error(error.stack || error.message);
  } finally {
    await h.teardown();
    await mongoose.disconnect().catch(() => {});
    process.exitCode = failed ? 1 : 0;
  }
})();
