"use strict";

// The staff "Lab requests" list: requests across patients, in the services the
// viewer may read, so progress can be updated without opening each record.
// Requests of a deleted record are left out, as the record itself is.

const LabRequest = require("../../models/LabRequest");
const User = require("../../models/User");
const { LAB_REQUEST_SERVICES } = require("../../config/clinicalOrders");
const { readableServiceKeys } = require("../medicalRecord/serviceOwnership");
const { identitiesByIds } = require("../masterList/medicalIdentityLookup");
const { orderCapabilities } = require("./orderAccess");
const { forStaff } = require("./orderView");
const { LAB_POPULATE } = require("./orderReadService");

const VIEWS = Object.freeze({
  in_progress: { statuses: ["ordered", "sample_collected", "processing"], sort: { createdAt: 1, _id: 1 } },
  to_review: { statuses: ["result_available"], sort: { updatedAt: 1, _id: 1 } },
  closed: { statuses: ["reviewed", "cancelled"], sort: { updatedAt: -1, _id: -1 } },
});

const pageOf = (criteria) => ({
  page: Math.min(10000, Math.max(1, parseInt(criteria.page, 10) || 1)),
  limit: Math.min(50, Math.max(1, parseInt(criteria.limit, 10) || 20)),
});

const scopeFor = (user, serviceType) => {
  const readable = readableServiceKeys(user).filter((key) => LAB_REQUEST_SERVICES.includes(key));
  return typeof serviceType === "string" && serviceType ? readable.filter((key) => key === serviceType) : readable;
};

const LIVE_RECORD = {
  from: "medicalrecords",
  localField: "medicalRecord",
  foreignField: "_id",
  pipeline: [{ $match: { deletedAt: null } }, { $project: { resident: 1, masterResidentId: 1, completedAt: 1 } }],
  as: "record",
};

// Names only: the list never carries the patient's other details.
const patientNamesFor = async (rows) => {
  const accountIds = rows.map((row) => row.record?.resident).filter(Boolean);
  const [accounts, identities] = await Promise.all([
    User.find({ _id: { $in: accountIds } }).select("fullname").lean(),
    identitiesByIds(rows.map((row) => row.record?.masterResidentId)),
  ]);
  const byAccount = new Map(accounts.map((account) => [String(account._id), account.fullname]));
  return (row) =>
    byAccount.get(String(row.record?.resident ?? "")) ?? identities.get(row.record?.masterResidentId)?.fullName ?? null;
};

const searchLabRequests = async (user, criteria = {}) => {
  const view = VIEWS[criteria.view] ? criteria.view : "in_progress";
  const { page, limit } = pageOf(criteria);
  const services = scopeFor(user, criteria.serviceType);
  if (services.length === 0) return { view, rows: [], total: 0, page, limit };

  const [result] = await LabRequest.aggregate([
    { $match: { status: { $in: VIEWS[view].statuses }, serviceType: { $in: services } } },
    { $lookup: LIVE_RECORD },
    { $match: { record: { $ne: [] } } },
    { $set: { record: { $first: "$record" } } },
    {
      $facet: {
        rows: [{ $sort: VIEWS[view].sort }, { $skip: (page - 1) * limit }, { $limit: limit }],
        total: [{ $count: "count" }],
      },
    },
  ]);

  const rows = await LabRequest.populate(result.rows, LAB_POPULATE);
  const nameOf = await patientNamesFor(rows);
  return {
    view,
    page,
    limit,
    total: result.total[0]?.count ?? 0,
    rows: rows.map((row) => {
      const { record, ...order } = row;
      return {
        ...forStaff(order),
        patientName: nameOf(row),
        visitDate: record.completedAt ?? null,
        capabilities: orderCapabilities(user, order.serviceType),
      };
    }),
  };
};

module.exports = { searchLabRequests, VIEWS };
