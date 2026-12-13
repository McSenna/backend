"use strict";

// The record detail carries the patient's address and master list ID for printouts; list rows
// never do. Everything here is invented.
const mongoose = require("mongoose");
const { createChecker, startHarness, createUser, finish } = require("./helpers/appointmentHarness");
const MedicalRecord = require("../../models/MedicalRecord");
const MasterResident = require("../../models/MasterResident");
const User = require("../../models/User");

(async () => {
  const { check, tally } = createChecker();
  const harness = await startHarness();
  const get = (path, token) => harness.request(path, { method: "GET", token });

  try {
    const { user: doctorUser, token: doctor } = await createUser("doctor");
    const { user: resident, token: residentToken } = await createUser("resident");
    const { address: accountAddress } = await User.findById(resident._id).lean();
    const record = await MedicalRecord.create({
      resident: resident._id, appointment: new mongoose.Types.ObjectId(), provider: doctorUser._id,
      providerRole: "doctor", serviceType: "general_checkup", assessment: "Test assessment", completedAt: new Date(),
    });
    const path = `/api/medical-record-masterlist/${record._id}`;

    const unlinked = (await get(path, doctor)).body.record;
    check("an unlinked account sends its own address", unlinked.patient.address === accountAddress, unlinked.patient.address);
    check("an unlinked account has no master list ID", unlinked.patient.masterResidentId === null);

    await MasterResident.collection.insertOne({ masterResidentId: "MSL-TEST0001", firstName: "Test", lastName: "Patient", address: "Purok 3, Test Barangay", isActive: true, deletedAt: null });
    await User.updateOne({ _id: resident._id }, { masterResidentId: "MSL-TEST0001" });

    const linked = (await get(path, doctor)).body.record;
    check("a linked account sends the master list ID", linked.patient.masterResidentId === "MSL-TEST0001");
    check("a linked account sends the master list address", linked.patient.address === "Purok 3, Test Barangay", linked.patient.address);
    check("the resident identity is unchanged", linked.resident.masterResidentId === null);

    const rows = (await get("/api/medical-record-masterlist", doctor)).body;
    check("list rows carry no address", !JSON.stringify(rows).includes("Test Barangay"));
    check("a resident cannot read the staff detail", (await get(path, residentToken)).status === 403);
  } catch (error) {
    check("the test ran to the end", false, error.message);
  } finally {
    await harness.stop();
    finish(tally());
  }
})();
