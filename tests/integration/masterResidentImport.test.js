"use strict";

// Masterlist file import end to end over HTTP: upload, answer a missing column,
// change the date order, choose Add anyway on one possible match, save, and
// check counts, batch fields, the audit entry, retries and a resident added by
// someone else between review and save. Every person here is invented.

const assert = require("node:assert/strict");
const User = require("../../models/User");
const MasterResident = require("../../models/MasterResident");
const MasterImportPreview = require("../../models/MasterImportPreview");
const SystemLog = require("../../models/SystemLog");
const { createMasterResident } = require("../../services/masterList/masterResidentAdmin");
const { xlsxBuffer } = require("../fixtures/masterlistImport/buildFiles");
const harness = require("./helpers/masterListHarness");
const { request, asAdmin } = harness;
const BASE = "/admin/master-residents/import";

const upload = async (headers, name, buffer) => {
  const form = new FormData();
  form.append("file", new Blob([buffer]), name);
  const response = await fetch(`${harness.apiUrl()}${BASE}/preview`, { method: "POST", headers: { Authorization: headers.Authorization, "X-Client-Platform": "web" }, body: form });
  return { status: response.status, encoding: response.headers.get("content-encoding"), body: await response.json() };
};

const staff = (role, email) => User.create({
  fullname: `Import ${role}`, email, password: "TestPass123!", role, status: "active", verified: true,
  gender: "female", dateOfBirth: new Date("1980-01-01"), address: "Test Hall",
});

const CSV = [
  "Apelyido,Pangalan,Born,Kasarian,Civil Status,Purok,Role,remarks",
  "Ramos,Liza,4/20/02,F,Single,6,midwife,ok",
  "Villar,Nestor,3/5/1990,M,Married,4,bhw,ok",
  "Dela Cruz,Ana,2/2/1992,F,Single,5,,ok",
  "Peñaflor,Rosa,6/1/1980,F,Married,3,,ok",
  "Ramos,Liza,4/20/02,F,Single,6,,copy",
  "Okoye,Bea,,F,Single,1,,no date",
  "Sison,Carl,7/7/1977,M,Single,2,,raced",
].join("\n");

(async () => {
  try {
    await harness.setup();
    await MasterImportPreview.init();
    const admin = asAdmin(await staff("admin", "import.admin@maslogcare.test"));
    const otherAdmin = asAdmin(await staff("admin", "import.other@maslogcare.test"));
    const bhw = asAdmin(await staff("bhw", "import.bhw@maslogcare.test"));
    const base = { middleName: "", suffix: "", sex: "female", barangay: "Maslog" };
    await createMasterResident({ ...base, lastName: "Delacruz", firstName: "ANA", dateOfBirth: "1992-02-02", civilStatus: "single", address: "Purok 5, East San Jose" }, null);
    await createMasterResident({ ...base, lastName: "Penaflor", firstName: "Rosa", dateOfBirth: "1980-06-01", civilStatus: "married", address: "Purok 9, Oraroy" }, null);

    // Role checks on every endpoint.
    assert.equal((await upload(bhw, "list.csv", Buffer.from(CSV))).status, 403);
    assert.equal((await request(`${BASE}/00000000-0000-0000-0000-000000000000/commit`, { method: "POST", headers: bhw, body: {} })).status, 403);

    // Upload errors carry a reason code.
    const wrongType = await upload(admin, "list.docx", Buffer.from("x"));
    assert.deepEqual([wrongType.status, wrongType.body.code, wrongType.body.reason], [400, "IMPORT_FILE_INVALID", "unsupported_type"]);
    const tooBig = await upload(admin, "big.csv", Buffer.alloc(5 * 1024 * 1024 + 10, 65));
    assert.equal(tooBig.body.reason, "too_large");

    // "Born" matches no field: only Date of birth is asked for.
    const first = await upload(admin, "P6-San-Jose.csv", Buffer.from(CSV));
    assert.equal(first.status, 201);
    assert.equal(first.body.stage, "needsColumns");
    assert.deepEqual(first.body.mapping.missing, ["dateOfBirth"]);
    const { previewId } = first.body;

    const reviewed = await request(`${BASE}/${previewId}/review`, { method: "POST", headers: admin, body: { overrides: { dateOfBirth: 2 } } });
    assert.equal(reviewed.status, 200);
    assert.equal(reviewed.headers["cache-control"], "no-store");
    const review = reviewed.body;
    assert.equal(review.stage, "review");
    assert.deepEqual(review.mapping.ignored, ["Role", "remarks"]);
    assert.deepEqual([review.dateFormat.order, review.dateFormat.source], ["monthFirst", "detected"]);
    const status = Object.fromEntries(review.rows.map((row) => [row.rowNumber, row.status]));
    assert.deepEqual(status, { 2: "ready", 3: "ready", 4: "duplicate", 5: "possible", 6: "duplicate", 7: "notEligible", 8: "ready" });
    assert.deepEqual(review.counts, { total: 7, ready: 3, duplicate: 2, possible: 1, possibleAdd: 0, notEligible: 1, toAdd: 3, skipped: 4 });
    assert.equal(review.rows.find((row) => row.rowNumber === 2).raw, undefined, "ready rows carry no original cells");
    assert.ok(review.rows.find((row) => row.rowNumber === 7).raw.includes("no date"));

    // Another admin can't see or save this import.
    assert.equal((await request(`${BASE}/${previewId}/review`, { method: "POST", headers: otherAdmin, body: {} })).status, 410);

    // A resident added by someone else after the review.
    await createMasterResident({ ...base, lastName: "Sison", firstName: "Carl", sex: "male", dateOfBirth: "1977-07-07", civilStatus: "single", address: "Purok 2, Pangulo" }, null);

    const stale = await request(`${BASE}/${previewId}/commit`, { method: "POST", headers: admin, body: { version: review.version - 1, decisions: {} } });
    assert.deepEqual([stale.status, stale.body.code], [409, "IMPORT_OUT_OF_DATE"]);

    const commitBody = { version: review.version, decisions: { 5: "add" } };
    const [saved, doubleClick] = await Promise.all([0, 1].map(() => request(`${BASE}/${previewId}/commit`, { method: "POST", headers: admin, body: commitBody })));
    const winner = saved.status === 201 ? saved : doubleClick;
    assert.ok([saved.status, doubleClick.status].includes(201));
    assert.deepEqual([winner.body.added, winner.body.notAdded, winner.body.total], [3, 4, 7]);
    assert.deepEqual(winner.body.newlyFound.map((row) => [row.rowNumber, row.status]), [[8, "duplicate"]]);
    assert.equal(winner.body.addedAnyway[0].rowNumber, 5);

    const imported = await MasterResident.find({ importBatchId: winner.body.batchId }).lean();
    assert.equal(imported.length, 3);
    assert.ok(imported.every((record) => record.role === "resident"), "a Role column is never imported");
    assert.ok(imported.every((record) => record.source === "import" && record.importFileName === "P6-San-Jose.csv" && record.importedAt));
    assert.deepEqual(imported.map((record) => record.address).sort(), ["Purok 3, Polique", "Purok 4, Gumihan", "Purok 6, West San Jose"]);
    assert.equal(imported.find((record) => record.lastName === "Ramos").dateOfBirth.toISOString().slice(0, 10), "2002-04-20");

    // A retry returns the first result and inserts nothing.
    const retry = await request(`${BASE}/${previewId}/commit`, { method: "POST", headers: admin, body: commitBody });
    assert.deepEqual([retry.status, retry.body.replayed, retry.body.added], [200, true, 3]);
    assert.equal(await MasterResident.countDocuments({ importBatchId: winner.body.batchId }), 3);
    const storedPreview = await MasterImportPreview.findOne({ previewId }).lean();
    assert.deepEqual([storedPreview.status, storedPreview.sheets.length], ["saved", 0]);

    // One audit entry, with counts and IDs but no names or file name.
    const logs = await SystemLog.find({ action: "MASTER_RESIDENTS_IMPORTED" }).lean();
    assert.equal(logs.length, 1);
    const logged = JSON.stringify(logs[0]);
    for (const personal of ["Ramos", "Liza", "2002-04-20", "P6-San-Jose"]) assert.ok(!logged.includes(personal), personal);
    assert.equal(logs[0].metadata.batchId, winner.body.batchId);

    // View in masterlist: the list filters to this batch.
    const listed = await request(`/admin/master-residents?importBatchId=${winner.body.batchId}&status=all`, { headers: admin });
    assert.equal(listed.body.pagination.total, 3);

    // Workbooks with several sheets ask which one; a discarded preview is gone.
    const workbook = xlsxBuffer({ Purok1: [["Last name", "First name", "DOB", "Sex", "Status", "Purok"], ["Uy", "Lea", "20/04/2002", "F", "Single", 1]], Purok2: [["Last name", "First name"], ["Go", "Tim"]] });
    const multi = await upload(admin, "two.xlsx", workbook);
    assert.deepEqual([multi.body.stage, multi.body.sheetList.map((sheet) => sheet.rowCount)], ["pickSheet", [1, 1]]);
    const chosen = await request(`${BASE}/${multi.body.previewId}/review`, { method: "POST", headers: admin, body: { sheet: "Purok1" } });
    assert.deepEqual([chosen.body.stage, chosen.body.dateFormat.order, chosen.body.rows[0].value.dateOfBirth], ["review", "dayFirst", "2002-04-20"]);
    const flipped = await request(`${BASE}/${multi.body.previewId}/review`, { method: "POST", headers: admin, body: { sheet: "Purok2" } });
    assert.equal(flipped.body.stage, "needsColumns");
    assert.equal((await request(`${BASE}/${multi.body.previewId}`, { method: "DELETE", headers: admin })).status, 200);
    assert.equal(await MasterImportPreview.countDocuments({ previewId: multi.body.previewId }), 0);
    assert.equal((await request(`${BASE}/${multi.body.previewId}/status`, { headers: admin })).status, 410);

    // A long file's review travels gzipped and still reads back whole.
    const long = ["Last name,First name,DOB,Sex,Status,Purok", ...Array.from({ length: 2000 }, (_v, i) => `Longlist${i},Ana,1990-01-01,F,Single,1`)].join("\n");
    const big = await upload(admin, "long.csv", Buffer.from(long));
    assert.deepEqual([big.status, big.encoding, big.body.rows.length], [201, "gzip", 2000]);

    console.log("masterResidentImport: all checks passed");
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    await harness.teardown();
  }
})();
