"use strict";
// The reset response is the same whether or not an account exists, so a request
// for an unknown address used to leave no trace and looked like a lost email.
// The log line says so without the address, which would reveal who has an account.
const assert = require("node:assert/strict");
const { test } = require("node:test");

const User = require("../../models/User");
const PasswordReset = require("../../models/PasswordReset");
const { issueResetCode } = require("../../services/passwordReset/resetCodeService");

const ADDRESS = "nobody.here@maslogcare.test";

test("an unknown address is logged without the address and nothing is stored", async () => {
  const realFindOne = User.findOne;
  const realCreate = PasswordReset.create;
  const realInfo = console.info;
  const realLog = console.log;
  const printed = [];
  let stored = false;

  User.findOne = () => ({ select: () => ({ lean: async () => null }) });
  PasswordReset.create = async () => {
    stored = true;
  };
  console.info = (...args) => printed.push(args.join(" "));
  console.log = (...args) => printed.push(args.join(" "));
  try {
    await issueResetCode(ADDRESS, {});
  } finally {
    User.findOne = realFindOne;
    PasswordReset.create = realCreate;
    console.info = realInfo;
    console.log = realLog;
  }

  const output = printed.join("\n");
  assert.match(output, /no account matches/i);
  assert.ok(!output.includes(ADDRESS), "the log must not contain the address");
  assert.ok(!output.includes("nobody.here"), "the log must not contain part of the address");
  assert.equal(stored, false);
});
