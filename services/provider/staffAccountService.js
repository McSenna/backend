"use strict";

const crypto = require("crypto");
const mongoose = require("mongoose");
const User = require("../../models/User");
const ProviderProfile = require("../../models/ProviderProfile");
const { RESIDENCY } = require("../../config/residency");
const { STAFF_ROLES, isProviderRole } = require("../../config/providerProfile");
const { checkEmailAddress } = require("../../utils/validation/emailAddress");
const { isValidFullName, validateDateOfBirth, isValidGender, isValidPhMobile, normalizePhMobile } = require("../../utils/validation");
const { issueResetCode } = require("../passwordReset/resetCodeService");
const { createSystemLog } = require("../systemLogService");
const { readProfileInput } = require("./profileRules");
const { badRequest, conflict } = require("../../utils/AppError");
const { ERROR_CODES, HTTP_STATUS } = require("../../utils/errorCodes");
const logger = require("../../utils/logger");

const ACCOUNT_FIELDS = ["fullname", "email", "phone", "gender", "dateOfBirth", "role", "profile"];
// Staff accounts carry the health center's address, as the default staff accounts do.
const HEALTH_CENTER_ADDRESS = `${RESIDENCY.barangay}, ${RESIDENCY.cityMunicipality}, ${RESIDENCY.province}`;

const invalid = (message, field) => badRequest(message, ERROR_CODES.VALIDATION_ERROR, { fieldErrors: { [field]: message } });

const readEmail = (value) => {
  const checked = checkEmailAddress(value);
  if (!checked.ok) throw invalid("Enter an email address like name@example.com.", "email");
  return checked.value.toLowerCase();
};

const readDateOfBirth = (value) => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid("Enter the date of birth as YYYY-MM-DD.", "dateOfBirth");
  const result = validateDateOfBirth(value);
  if (!result.isValid) throw invalid("Enter a date of birth in the past.", "dateOfBirth");
  return new Date(`${value}T00:00:00.000Z`);
};

const readPhone = (value) => {
  if (value === undefined || value === null || String(value).trim() === "") return "";
  if (!isValidPhMobile(value)) throw invalid("Use an 11-digit mobile number, like 09171234567.", "phone");
  return normalizePhMobile(value);
};

const readAccount = (body = {}) => {
  const unknown = Object.keys(body).filter((key) => !ACCOUNT_FIELDS.includes(key));
  if (unknown.length > 0) throw badRequest("Send only name, email, mobile number, gender, date of birth, role and profile.", ERROR_CODES.VALIDATION_ERROR);

  const fullname = String(body.fullname ?? "").trim().replace(/\s+/g, " ");
  if (!isValidFullName(fullname)) throw invalid("Enter the full name, 2 to 100 characters.", "fullname");
  if (!STAFF_ROLES.includes(body.role)) throw invalid("Choose admin, doctor, midwife or BHW.", "role");
  if (!isValidGender(body.gender)) throw invalid("Choose a gender.", "gender");

  const account = {
    fullname,
    email: readEmail(body.email),
    phone: readPhone(body.phone),
    gender: String(body.gender).toLowerCase(),
    dateOfBirth: readDateOfBirth(body.dateOfBirth),
    role: body.role,
  };
  if (!isProviderRole(account.role) && body.profile != null) throw invalid("Admin accounts have no provider profile.", "profile");
  const profile = isProviderRole(account.role) ? readProfileInput(body.profile ?? {}, account.role) : null;
  return { account, profile };
};

const emailTaken = () => conflict("That email already has an account. Use a different email.", ERROR_CODES.EMAIL_EXISTS);

// Nobody ever learns this password: the new staff member sets their own with the emailed code.
const unusablePassword = () => crypto.randomBytes(24).toString("base64url");

const saveAccount = async ({ account, profile, actorId }) => {
  const session = await mongoose.startSession();
  try {
    let user;
    await session.withTransaction(async () => {
      [user] = await User.create(
        [{ ...account, address: HEALTH_CENTER_ADDRESS, password: unusablePassword(), status: "active", verified: true, approved_by: actorId, approved_at: new Date() }],
        { session }
      );
      if (profile) await ProviderProfile.create([{ ...profile, user: user._id, createdBy: actorId, updatedBy: actorId }], { session });
    });
    return user;
  } catch (error) {
    if (error?.code === 11000) throw emailTaken();
    throw error;
  } finally {
    await session.endSession();
  }
};

// The account is kept when the email fails; the admin is told to send the code again.
const sendSetupCode = async (email, req) => {
  try {
    await issueResetCode(email, req, { requireDelivery: true });
    return true;
  } catch (error) {
    logger.warn("Setup code for a new staff account was not sent", { route: "admin-staff", errorName: error?.name, statusCode: error?.statusCode ?? null });
    return false;
  }
};

/** Creates a staff account (and its provider profile), then emails the code the person uses to set a password. */
const createStaffAccount = async ({ body, req }) => {
  const { account, profile } = readAccount(body);
  if (await User.exists({ email: account.email })) throw emailTaken();

  const actorId = req.user.userId;
  const user = await saveAccount({ account, profile, actorId });
  const setupEmailSent = await sendSetupCode(user.email, req);

  await createSystemLog({
    req,
    action: "USER_CREATED",
    role: req.user.role,
    description: `Admin created a ${user.role} account for ${user.fullname}`,
    resource: "User",
    resourceId: String(user._id),
    metadata: { targetUserId: String(user._id), newRole: user.role, hasProviderProfile: Boolean(profile), setupEmailSent },
  });

  return { status: HTTP_STATUS.CREATED, userId: String(user._id), setupEmailSent };
};

module.exports = { createStaffAccount, HEALTH_CENTER_ADDRESS };
