"use strict";

// Account recovery must end every session opened with the old password, like a password change does.
process.env.EMAIL_PROVIDER = "mock";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-key-1234567890";
const http = require("http");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const { MongoMemoryServer } = require("mongodb-memory-server");
const { createApp } = require("../../app");
const User = require("../../models/User");
const PasswordReset = require("../../models/PasswordReset");

let passed = 0;
let failed = 0;
const check = (name, condition, detail = "") => {
  if (condition) { passed += 1; console.log(`  PASS  ${name}`); return; }
  failed += 1;
  console.log(`  FAIL  ${name}${detail ? ` (${detail})` : ""}`);
};

const call = (baseUrl, path, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    const req = http.request(new URL(`${baseUrl}${path}`), { method, headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve({ status: res.statusCode, body: data ? JSON.parse(data) : {} }));
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });

(async () => {
  const mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  const server = http.createServer(createApp());
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  try {
    const user = await User.create({
      fullname: "Test Recovery Resident", email: "recovery@maslogcare.test", password: "InitialPass123!",
      role: "resident", verified: true, status: "approved", phone: "09170000001", gender: "female",
      dateOfBirth: new Date("1990-01-01"), address: "Maslog, Legazpi City, Albay", approved_at: new Date(),
    });
    const oldToken = jwt.sign({ userId: String(user._id), role: "resident", platform: "mobile", tokenVersion: 0 }, process.env.JWT_SECRET, { expiresIn: "1h" });
    const asOld = { Authorization: `Bearer ${oldToken}`, "X-Client-Platform": "mobile" };

    const before = await call(baseUrl, "/appointments/me", { headers: asOld });
    check("old session works before the reset", before.status === 200, `status ${before.status}`);

    await PasswordReset.create({ email: user.email, user: user._id, otp: "123456", otpExpires: new Date(Date.now() + 600000), verifiedAt: new Date() });
    const reset = await call(baseUrl, "/reset-password", { method: "POST", body: { email: user.email, code: "123456", newPassword: "Recovered456!" } });
    check("reset succeeds", reset.status === 200, `status ${reset.status}`);

    const stored = await User.findById(user._id).select("tokenVersion");
    check("reset bumps tokenVersion", (stored.tokenVersion ?? 0) === 1, `tokenVersion ${stored.tokenVersion}`);

    const after = await call(baseUrl, "/appointments/me", { headers: asOld });
    check("old session is refused after the reset", after.status === 401, `status ${after.status}`);

    const login = await call(baseUrl, "/login", { method: "POST", headers: { "X-Client-Platform": "mobile" }, body: { email: user.email, password: "Recovered456!" } });
    check("new password signs in", login.status === 200, `status ${login.status}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    await mongod.stop();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
