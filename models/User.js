"use strict";

const mongoose = require("mongoose");
const { identityFields } = require("./user/identityFields");
const { contactFields } = require("./user/contactFields");
const { accountFields } = require("./user/accountFields");
const { doctorNumberFields } = require("./user/doctorNumberFields");
const { attachPasswordHashing } = require("./user/passwordHashing");
const { VALID_STATUSES, BLOCKED_STATUSES, resolveUserStatus } = require("./user/userStatus");

const UserSchema = new mongoose.Schema(
  {
    ...identityFields,
    ...contactFields,
    ...accountFields,
    ...doctorNumberFields,
  },
  {
    timestamps: true,
    collection: "resident",
  }
);

UserSchema.index({ role: 1, verified: 1 });
UserSchema.index({ organizationId: 1 });
UserSchema.index({ lastLogin: -1, _id: -1 });
UserSchema.index({ createdAt: -1, _id: -1 });
// One account per master list record. Partial, so the many accounts without a
// link never collide.
UserSchema.index(
  { masterResidentId: 1 },
  { unique: true, partialFilterExpression: { masterResidentId: { $type: "string" } } }
);

UserSchema.pre("validate", function () {
  if (this.gender) {
    this.gender = this.gender.toLowerCase().trim();
  }
});

attachPasswordHashing(UserSchema);

UserSchema.methods.toJSON = function () {
  const user = this.toObject();
  delete user.password;
  delete user.tokenVersion;
  return user;
};

const User = mongoose.model("User", UserSchema, "users");

module.exports = User;
module.exports.VALID_STATUSES = VALID_STATUSES;
module.exports.BLOCKED_STATUSES = BLOCKED_STATUSES;
module.exports.resolveUserStatus = resolveUserStatus;
