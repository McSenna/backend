"use strict";

// Prescriptions and lab requests. Each change is re-read through the read
// service and sent to the same audiences the REST read allows: staff who read
// the record's service (a draft only to its prescriber), and the resident
// accounts that own the record, in the resident shape (no drafts, notes or
// unreviewed values). Orders of a deleted record are not sent.

const Prescription = require("../../models/Prescription");
const LabRequest = require("../../models/LabRequest");
const MedicalRecord = require("../../models/MedicalRecord");
const { readPrescriptionsOf, readLabRequestsOf } = require("../../services/clinicalOrder/orderReadService");
const { forStaff, residentPrescription, residentLabRequest } = require("../../services/clinicalOrder/orderView");
const { RECORD_FIELDS } = require("../../services/clinicalOrder/orderRecord");
const { residentOwnersOf } = require("../../services/medicalRecord/residentRecordQuery");
const { broadcast } = require("../broadcast");
const { STAFF_ROOM, recordReaderRooms, userRoom, roleRoom } = require("../rooms");
const { splitChanges } = require("./shared");

const liveRecordsOf = async (orders) => {
  const records = await MedicalRecord.find({ _id: { $in: orders.map((order) => order.medicalRecord) } })
    .select(RECORD_FIELDS)
    .lean();
  return new Map(records.map((record) => [String(record._id), record]));
};

const publisherFor = ({ name, model, read, staffResource, residentResource, toResident, isPrivate }) => {
  const publish = async (changes) => {
    const { liveIds, deletedIds, actionOf } = splitChanges(changes);

    if (liveIds.length > 0) {
      const orders = await read({ _id: { $in: liveIds } });
      const records = await liveRecordsOf(orders);
      for (const order of orders) {
        const record = records.get(String(order.medicalRecord));
        if (!record) continue;
        const action = actionOf(order._id);
        const staffRooms = isPrivate(order) ? [userRoom(order.prescriber?._id ?? order.prescriber)] : recordReaderRooms(order.serviceType);
        broadcast(staffResource, action, forStaff(order), staffRooms);
        if (isPrivate(order)) continue;
        const owners = await residentOwnersOf(record);
        if (owners.length > 0) broadcast(residentResource, action, toResident(order), owners.map(userRoom));
      }
    }

    // Only unissued drafts are ever removed; nothing is left to authorize
    // against, so readers reload instead of receiving the id.
    if (deletedIds.length > 0) {
      broadcast(staffResource, "resync", {}, [STAFF_ROOM]);
      broadcast(residentResource, "resync", {}, [roleRoom("resident")]);
    }
  };
  return { name, model, publish };
};

module.exports = [
  publisherFor({
    name: "prescriptions",
    model: Prescription,
    read: readPrescriptionsOf,
    staffResource: "prescription",
    residentResource: "myPrescription",
    toResident: residentPrescription,
    isPrivate: (order) => order.status === "draft",
  }),
  publisherFor({
    name: "labRequests",
    model: LabRequest,
    read: readLabRequestsOf,
    staffResource: "labRequest",
    residentResource: "myLabRequest",
    toResident: residentLabRequest,
    isPrivate: () => false,
  }),
];
