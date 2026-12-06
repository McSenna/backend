"use strict";

require("dotenv").config({ path: require("path").join(__dirname, "..", "..", ".env") });

const http = require("http");
const { URL } = require("url");

const BASE = process.env.TEST_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}/api`;
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || "maslog@admin.gov.ph";
const ADMIN_PASSWORD = process.env.ADMIN_DEFAULT_PASSWORD || "MaslogAdmin@2025";

const TAG = "verify-e2e";
const PASSWORD = "TestPass123!";
const emailFor = (key) => `${TAG}.${key}@maslogcare.test`;

const NATIVE = { "User-Agent": "okhttp/4.9.2", "X-Client-Platform": "mobile" };
const WEB = {
  Origin: "http://localhost:8081",
  Referer: "http://localhost:8081/",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "cross-site",
  "Sec-Fetch-Dest": "empty",
  "X-Client-Platform": "web",
  "User-Agent":
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36",
};

let passed = 0;
let failed = 0;
const failures = [];

function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function request(method, path, { body, token, headers = {}, raw = false } = {}) {
  const url = new URL(path.startsWith("http") ? path : `${BASE}${path}`);
  const payload = body === undefined ? null : JSON.stringify(body);

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        method,
        hostname: url.hostname,
        port: url.port,
        path: `${url.pathname}${url.search}`,
        headers: {
          "Content-Type": "application/json",
          ...(payload ? { "Content-Length": Buffer.byteLength(payload) } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          if (raw) {
            resolve({ status: res.statusCode, headers: res.headers, buffer });
            return;
          }
          try {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              data: JSON.parse(buffer.toString("utf8")),
            });
          } catch {
            resolve({ status: res.statusCode, headers: res.headers, text: buffer.toString("utf8") });
          }
        });
      }
    );

    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

// Made-up ID photos printed with the sign-up's details, so the server's ID check
// verifies them. Each sign-up gets its own ID number.
const ID_NUMBERS = { approve: "1234-5678-9012-4101", reject: "1234-5678-9012-4102" };
const surnameFor = (key) => (key === "reject" ? "Rejectee" : "Approvee");

async function idPhotos(key) {
  const { idCardPhoto, asDataUri } = require("../fixtures/idCardImage");
  const printed = {
    lastName: surnameFor(key).toUpperCase(),
    givenNames: "TEST",
    middleName: "VERIFICATION",
    birthDate: "JUNE 15, 1995",
    idNumber: ID_NUMBERS[key],
    address: "PUROK 3, RIZAL STREET, MASLOG",
  };
  const [front, back] = await Promise.all([idCardPhoto({}, printed), idCardPhoto({ blur: 1 }, printed)]);
  return { idType: "philsys", idNumber: ID_NUMBERS[key], idDocument: asDataUri(front), idDocumentBack: asDataUri(back) };
}

function registrationPayload(key, overrides = {}) {
  return {
    firstName: "Test",
    middleName: "Verification",
    surname: surnameFor(key),
    suffix: "",
    dateOfBirth: "1995-06-15",
    sex: "female",
    civilStatus: "single",
    contactNumber: "09171234567",
    email: emailFor(key),
    password: PASSWORD,
    address: {
      houseNumberOrPurok: "Purok 3",
      street: "Rizal Street",
      barangay: process.env.RESIDENT_BARANGAY || "Maslog",
      cityMunicipality: process.env.RESIDENT_CITY_MUNICIPALITY || "Legazpi City",
      province: process.env.RESIDENT_PROVINCE || "Albay",
    },
    ...overrides,
  };
}

// Registration requires a completed email-OTP step. The OTP arrives by email, so seed the verified
// state directly and hand back the token the client would normally receive.
async function verifiedEmailToken(email) {
  const crypto = require("crypto");
  const mongoose = require("mongoose");
  const EmailVerification = require("../../models/EmailVerification");

  await mongoose.connect(process.env.MONGO_URI);
  const token = crypto.randomBytes(32).toString("hex");
  const inAnHour = new Date(Date.now() + 60 * 60 * 1000);
  await EmailVerification.findOneAndUpdate(
    { email },
    {
      $set: {
        email,
        verified: true,
        verifiedAt: new Date(),
        verificationToken: token,
        tokenExpires: inAnHour,
        expiresAt: inAnHour,
      },
      $unset: { consumedAt: 1 },
    },
    { upsert: true }
  );
  await mongoose.disconnect();
  return token;
}

async function verifiedRegistration(key, overrides = {}) {
  const photos = ID_NUMBERS[key] ? await idPhotos(key) : {};
  const payload = registrationPayload(key, { ...photos, ...overrides });
  return { ...payload, emailVerificationToken: await verifiedEmailToken(payload.email) };
}

async function cleanup() {
  const mongoose = require("mongoose");
  const connectDB = require("../../config/db");
  const User = require("../../models/User");
  const ResidentVerification = require("../../models/ResidentVerification");
  const Notification = require("../../models/Notification");
  const EmailVerification = require("../../models/EmailVerification");
  const { deleteIdDocumentFile } = require("../../services/storageService");

  await connectDB();

  const users = await User.find({ email: new RegExp(`^${TAG}\\.`, "i") })
    .select("_id")
    .lean();
  const userIds = users.map((user) => user._id);

  if (userIds.length > 0) {
    const verifications = await ResidentVerification.find({ user: { $in: userIds } })
      .select("idFilePath idBackFilePath")
      .lean();
    for (const verification of verifications) {
      await deleteIdDocumentFile(verification.idFilePath);
      await deleteIdDocumentFile(verification.idBackFilePath);
    }
    await ResidentVerification.deleteMany({ user: { $in: userIds } });
    await Notification.deleteMany({ recipient: { $in: userIds } });
    await User.deleteMany({ _id: { $in: userIds } });
  }

  await EmailVerification.deleteMany({ email: new RegExp(`^${TAG}\\.`, "i") });

  await mongoose.disconnect();
  return userIds.length;
}

async function run() {
  console.log(`\nTarget: ${BASE}\n`);

  try {
    const health = await request("GET", "/health");
    if (health.status !== 200) throw new Error(`health returned ${health.status}`);
  } catch (error) {
    console.error(`Cannot reach the API at ${BASE} — is the server running?`);
    console.error(`  ${error.message}`);
    process.exit(1);
  }

  await cleanup();

  console.log("=== Registration ===");

  const registered = await request("POST", "/register", {
    body: await verifiedRegistration("approve"),
    headers: NATIVE,
  });
  check(
    "a valid registration is accepted",
    registered.status === 201,
    `status ${registered.status} ${JSON.stringify(registered.data ?? registered.text)}`
  );
  check(
    "the response reports pending verification rather than a session",
    registered.data?.status === "pending" && !registered.data?.token,
    JSON.stringify(registered.data)
  );

  // Installed app builds from 2026-11-26 to 2026-12-01 sent no ID. Every
  // sign-up now needs both sides, so those are refused with a clear message.
  const noId = await request("POST", "/register", {
    body: await verifiedRegistration("noid"),
    headers: NATIVE,
  });
  check(
    "a sign-up without ID photos is refused",
    noId.status === 400 && /front of your ID/i.test(noId.data?.message ?? ""),
    `status ${noId.status} ${JSON.stringify(noId.data ?? noId.text)}`
  );

  console.log("\n=== Login is blocked while pending ===");

  const pendingLogin = await request("POST", "/login", {
    body: { email: emailFor("approve"), password: PASSWORD },
    headers: NATIVE,
  });
  check(
    "a pending resident is refused with 403 ACCOUNT_PENDING_VERIFICATION",
    pendingLogin.status === 403 && pendingLogin.data?.code === "ACCOUNT_PENDING_VERIFICATION",
    `status ${pendingLogin.status} code ${pendingLogin.data?.code}`
  );
  check("no token is issued to a pending resident", !pendingLogin.data?.token);

  console.log("\n=== Admin review ===");

  const adminLogin = await request("POST", "/login", {
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
    headers: WEB,
  });
  const adminToken = adminLogin.data?.token;
  check(
    "the administrator can sign in",
    adminLogin.status === 200 && Boolean(adminToken),
    `status ${adminLogin.status} ${JSON.stringify(adminLogin.data?.message ?? "")}`
  );

  if (!adminToken) {
    console.error("\nCannot continue without an administrator session.");
    await finish();
    return;
  }

  const listed = await request("GET", "/admin/user-requests?status=pending&limit=50", {
    token: adminToken,
    headers: WEB,
  });
  check("the pending queue is readable by an admin", listed.status === 200);

  const ours = (listed.data?.requests ?? []).find(
    (item) => item.resident?.email === emailFor("approve")
  );
  check("the new registration appears in the queue", Boolean(ours));
  check(
    "the queue shows the ID as stored, masked to its last 4 digits",
    Boolean(ours) && ours.hasIdDocument === true && ours.maskedIdNumber === "**** 4101",
    JSON.stringify(ours)
  );
  check(
    "the queue never carries the full ID number",
    Boolean(ours) && !JSON.stringify(ours).includes("1234-5678")
  );
  check(
    "the queue never carries the stored file path",
    Boolean(ours) && !JSON.stringify(ours).includes("idFilePath")
  );
  check(
    "the queue reports counts for the tab badges",
    typeof listed.data?.counts?.pending === "number"
  );

  const requestId = ours?._id;
  if (!requestId) {
    console.error("\nCannot continue without the created request.");
    await finish();
    return;
  }

  const detail = await request(`GET`, `/admin/user-requests/${requestId}`, {
    token: adminToken,
    headers: WEB,
  });
  check("the review detail loads", detail.status === 200);
  const verification = detail.data?.request?.verification;
  check(
    "the review detail links the ID document and its check",
    verification?.hasIdDocument === true &&
      typeof verification?.documentUrl === "string" &&
      verification?.idCheck?.status === "verified",
    JSON.stringify(verification)
  );

  console.log("\n=== The ID document route stays admin-only ===");

  const document = await request("GET", `/admin/user-requests/${requestId}/document`, {
    token: adminToken,
    headers: WEB,
  });
  check(
    "an admin can open the submitted ID document",
    document.status === 200,
    `status ${document.status}`
  );

  const anonymous = await request("GET", `/admin/user-requests/${requestId}/document`, {
    headers: WEB,
  });
  check(
    "an unauthenticated request for the document is refused",
    anonymous.status === 401 || anonymous.status === 403,
    `status ${anonymous.status}`
  );

  const traversal = await request(
    "GET",
    "/admin/user-requests/..%2F..%2F..%2F.env/document",
    { token: adminToken, headers: WEB }
  );
  check(
    "a traversal in place of the id is refused, not resolved",
    traversal.status === 400 || traversal.status === 404,
    `status ${traversal.status}`
  );

  console.log("\n=== Approval ===");

  const approved = await request("PATCH", `/admin/user-requests/${requestId}/approve`, {
    token: adminToken,
    headers: WEB,
  });
  check("the request can be approved", approved.status === 200, `status ${approved.status}`);
  check(
    "the verification is recorded as approved",
    approved.data?.verification?.verificationStatus === "approved"
  );

  const reapprove = await request("PATCH", `/admin/user-requests/${requestId}/approve`, {
    token: adminToken,
    headers: WEB,
  });
  check(
    "approving twice is refused rather than applied again",
    reapprove.status === 409,
    `status ${reapprove.status}`
  );

  const approvedLogin = await request("POST", "/login", {
    body: { email: emailFor("approve"), password: PASSWORD },
    headers: NATIVE,
  });
  check(
    "the approved resident can now sign in",
    approvedLogin.status === 200 && Boolean(approvedLogin.data?.token),
    `status ${approvedLogin.status} code ${approvedLogin.data?.code}`
  );

  console.log("\n=== Rejection ===");

  const secondRegistration = await request("POST", "/register", {
    body: await verifiedRegistration("reject"),
    headers: NATIVE,
  });
  check("a second registration is accepted", secondRegistration.status === 201);

  const pendingAgain = await request("GET", "/admin/user-requests?status=pending&limit=50", {
    token: adminToken,
    headers: WEB,
  });
  const second = (pendingAgain.data?.requests ?? []).find(
    (item) => item.resident?.email === emailFor("reject")
  );
  check("the second registration is queued", Boolean(second));

  if (second) {
    const noReason = await request("PATCH", `/admin/user-requests/${second._id}/reject`, {
      token: adminToken,
      headers: WEB,
      body: {},
    });
    check("rejecting without a reason is refused", noReason.status === 400, `status ${noReason.status}`);

    const otherNoRemarks = await request("PATCH", `/admin/user-requests/${second._id}/reject`, {
      token: adminToken,
      headers: WEB,
      body: { reason: "Other", remarks: "" },
    });
    check(
      '"Other" without remarks is refused',
      otherNoRemarks.status === 400,
      `status ${otherNoRemarks.status}`
    );

    const rejected = await request("PATCH", `/admin/user-requests/${second._id}/reject`, {
      token: adminToken,
      headers: WEB,
      body: { reason: "Incomplete registration information" },
    });
    check("the request can be rejected with a reason", rejected.status === 200, `status ${rejected.status}`);
    check(
      "the reason is recorded on the verification",
      rejected.data?.verification?.rejectionReason === "Incomplete registration information"
    );

    const rejectedLogin = await request("POST", "/login", {
      body: { email: emailFor("reject"), password: PASSWORD },
      headers: NATIVE,
    });
    check(
      "a rejected resident is refused with 403 REGISTRATION_REJECTED",
      rejectedLogin.status === 403 && rejectedLogin.data?.code === "REGISTRATION_REJECTED",
      `status ${rejectedLogin.status} code ${rejectedLogin.data?.code}`
    );
  }

  console.log("\n=== Non-admin access ===");

  const residentToken = approvedLogin.data?.token;
  if (residentToken) {
    const asResident = await request("GET", "/admin/user-requests", {
      token: residentToken,
      headers: NATIVE,
    });
    check(
      "a resident cannot read the verification queue",
      asResident.status === 403,
      `status ${asResident.status}`
    );

    const residentDocument = await request("GET", `/admin/user-requests/${requestId}/document`, {
      token: residentToken,
      headers: NATIVE,
    });
    check(
      "a resident cannot stream another resident's ID",
      residentDocument.status === 403,
      `status ${residentDocument.status}`
    );
  } else {
    check("a resident session was available for the negative tests", false, "no resident token");
  }

  await finish();
}

async function finish() {
  console.log("\n=== Cleanup ===");
  try {
    const removed = await cleanup();
    console.log(`  Removed ${removed} test account(s) and their documents.`);
  } catch (error) {
    console.log(`  Cleanup failed: ${error.message}`);
  }

  console.log("\n==================================================");
  console.log(`  ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    console.log("\nFailures:");
    failures.forEach((line) => console.log(`  - ${line}`));
  }
  console.log("==================================================\n");

  process.exit(failed > 0 ? 1 : 0);
}

run().catch(async (error) => {
  console.error("Test suite crashed:", error);
  try {
    await cleanup();
  } catch {
  }
  process.exit(1);
});
