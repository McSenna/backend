"use strict";

const User = require("../../models/User");
const PendingRegistration = require("../../models/register");
const ResidentVerification = require("../../models/ResidentVerification");
const Notification = require("../../models/Notification");
const logger = require("../../utils/logger");
const { normalizeProfilePhoto } = require("../../utils/profilePhoto");
const { badRequest, conflict } = require("../../utils/AppError");
const { ERROR_CODES } = require("../../utils/errorCodes");
const { resolveRegistrationProfile } = require("./registrationProfile");
const { assertEmailVerification, consumeEmailVerification } = require("./emailVerificationConfirm");
const { createResidentAccount } = require("./registrationDecision");
const { emailVerifiedStamp } = require("../recordRequest/accountEmail");
const { runMasterListCheck } = require("../masterList/masterListMatcher");
const { saveGovernmentIdDocument, deleteIdDocumentFile } = require("../storageService");
const { verifyRegistrationId } = require("../idCheck/registrationIdCheck");

const resolvePhoto = (body) => {
  const incoming = body.profilePhoto ?? body.profileImage ?? body.photo ?? "";
  const normalized = normalizeProfilePhoto(incoming);
  if (!normalized.ok) {
    throw badRequest(normalized.message, ERROR_CODES.INVALID_PHOTO);
  }
  return normalized.profilePhoto || "";
};

// Notifications are best effort: a failure is logged and never undoes a sign-up.
const notify = async (buildNotifications, failureMessage) => {
  try {
    const notifications = await buildNotifications();
    if (notifications.length > 0) await Notification.insertMany(notifications);
  } catch (notifErr) {
    logger.warn(failureMessage, { error: notifErr.message });
  }
};

const notifyAdminsOfRegistration = (user, verified) =>
  notify(async () => {
    const admins = await User.find({ role: "admin" }).select("_id").lean();
    return admins.map((admin) => ({
      recipient: admin._id,
      type: "resident_verification",
      title: verified ? "Resident Verified Automatically" : "New Resident Registration",
      body: verified
        ? `${user.fullname} registered and was verified against the Barangay Master List.`
        : `A new Resident registration for ${user.fullname} is waiting for verification.`,
      tone: "info",
    }));
  }, "Failed to notify admins of new resident registration");

const notifyResidentVerified = (user) =>
  notify(
    () => [
      {
        recipient: user._id,
        type: "resident_approved",
        title: "Account Approved",
        body: "Your MaslogCare registration has been approved. You may now log in to your account.",
        tone: "success",
      },
    ],
    "Failed to notify resident of automatic verification"
  );

// One ID number on two live registrations is a sign of a borrowed or shared ID.
// No number read means nothing to compare; older records hold "" and must never count.
const isIdNumberInUse = async (idNumberHash) =>
  Boolean(idNumberHash) && Boolean(await ResidentVerification.exists({ idNumberHash, verificationStatus: { $ne: "rejected" } }));

const submitResidentRegistration = async (body) => {
  const profile = resolveRegistrationProfile(body ?? {});
  const profilePhoto = resolvePhoto(body);

  const existingUser = await User.findOne({ email: profile.email }).lean();
  if (existingUser) {
    throw conflict("An account with this email already exists.", ERROR_CODES.EMAIL_EXISTS);
  }

  const emailProof = { email: profile.email, verificationToken: body?.emailVerificationToken };
  // Cheap refusals first: an unverified email never reaches the ID reader.
  await assertEmailVerification(emailProof);

  const frontInput = body?.idDocument;
  const backInput = body?.idDocumentBack;
  if (!frontInput) throw badRequest("The front of your ID is required.", ERROR_CODES.VALIDATION_ERROR);
  if (!backInput) throw badRequest("The back of your ID is required.", ERROR_CODES.VALIDATION_ERROR);
  const idVerificationMode = body?.idVerificationMode === "extract" ? "extract" : "manual";

  // Before the email code is used up, so a photo to retake or a mismatch to fix
  // does not make the resident verify their email again.
  const idResult = await verifyRegistrationId(body);
  const idCheck = { ...idResult.idCheck, duplicateIdNumber: await isIdNumberInUse(idResult.idNumberHash) };
  if (idCheck.duplicateIdNumber) idCheck.reviewRequested = true;

  await consumeEmailVerification(emailProof);

  let idFront = null;
  let idBack = null;
  try {
    idFront = await saveGovernmentIdDocument(frontInput, "id-front");
    idBack = await saveGovernmentIdDocument(backInput, "id-back");
  } catch (error) {
    if (idFront) await deleteIdDocumentFile(idFront.filePath);
    throw error;
  }

  const initialCheck = await runMasterListCheck({
    profile,
    dateOfBirthInput: body?.dateOfBirth || body?.birthdate,
  });

  await PendingRegistration.deleteMany({ email: profile.email });

  let userAndDecision;
  try {
    userAndDecision = await createResidentAccount({
      accountFields: { ...profile, role: "resident", profilePhoto, ...emailVerifiedStamp(profile.email) },
      masterListCheck: initialCheck,
      idVerified: idCheck.status === "verified" && !idCheck.duplicateIdNumber,
    });
  } catch (error) {
    await deleteIdDocumentFile(idFront.filePath);
    await deleteIdDocumentFile(idBack.filePath);
    throw error;
  }

  const { user, decision, masterListCheck } = userAndDecision;

  const verification = await ResidentVerification.create({
    user: user._id,
    ...decision.verificationFields,
    idFilePath: idFront.filePath,
    idFileName: idFront.fileName,
    idMimeType: idFront.mimeType,
    idFileSize: idFront.fileSize,
    idBackFilePath: idBack.filePath,
    idBackFileName: idBack.fileName,
    idBackMimeType: idBack.mimeType,
    idBackFileSize: idBack.fileSize,
    idVerificationMode,
    idType: idResult.idType,
    idTypeName: idResult.idTypeName,
    idNumberHash: idResult.idNumberHash,
    idNumberLast4: idResult.idNumberLast4,
    idCheck,
    masterListCheck,
  });

  await notifyAdminsOfRegistration(user, decision.verified);
  if (decision.verified) await notifyResidentVerified(user);

  return {
    user,
    verification,
    verified: decision.verified,
    masterListOutcome: masterListCheck.outcome,
    idCheckStatus: idCheck.status,
  };
};

module.exports = { submitResidentRegistration };
