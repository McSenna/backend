"use strict";

const mongoose = require("mongoose");
const IdCheckSchema = require("./idCheckSchema");
const { maskIdNumber } = require("../config/idVerification");
const {
  MATCH_OUTCOMES,
  MATCH_REASONS,
  VERIFICATION_METHODS,
} = require("../config/masterList");

const ResidentVerificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    // Government ID fields are filled only on registrations made before the
    // ID step was removed (2026-11-26). New registrations leave them empty and
    // are verified against the Barangay Master List or by admin review.
    idType: {
      type: String,
      default: "",
      trim: true,
      index: true,
    },
    idTypeName: {
      type: String,
      default: "",
      trim: true,
    },
    idNumber: {
      type: String,
      default: "",
      trim: true,
      maxlength: [100, "ID Number must not exceed 100 characters"],
    },
    idFilePath: {
      type: String,
      default: "",
      trim: true,
    },
    idFileName: {
      type: String,
      default: "",
      trim: true,
    },
    idMimeType: {
      type: String,
      default: "",
      trim: true,
    },
    idFileSize: {
      type: Number,
      default: 0,
    },
    idBackFilePath: {
      type: String,
      default: "",
      trim: true,
    },
    idBackFileName: {
      type: String,
      default: "",
      trim: true,
    },
    idBackMimeType: {
      type: String,
      default: "",
      trim: true,
    },
    idBackFileSize: {
      type: Number,
      default: 0,
    },
    idVerificationMode: {
      type: String,
      enum: ["manual", "extract"],
      default: "manual",
    },
    // Since 2026-12-02 the ID number is never stored: a keyed hash spots one ID
    // used for two accounts, and the last four help an admin compare by eye.
    idNumberHash: {
      type: String,
      default: "",
      select: false,
    },
    idNumberLast4: {
      type: String,
      default: "",
      maxlength: 4,
    },
    // The server's check of the ID photos against the typed details at sign-up.
    idCheck: { type: IdCheckSchema, default: undefined },
    verificationStatus: {
      type: String,
      enum: {
        values: ["pending", "approved", "rejected"],
        message: "Status must be pending, approved, or rejected",
      },
      default: "pending",
      index: true,
    },
    verifiedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
    rejectionReason: {
      type: String,
      default: "",
      trim: true,
    },
    rejectionRemarks: {
      type: String,
      default: "",
      trim: true,
    },
    // "master_list" means the server verified the account on its own, so
    // verifiedBy stays null; "admin_review" means an admin decides.
    verificationMethod: {
      type: String,
      enum: Object.values(VERIFICATION_METHODS),
      default: VERIFICATION_METHODS.ADMIN_REVIEW,
    },
    // Result of the master list check at sign-up. Admin-only: residents never
    // see it, and it holds record IDs rather than copies of the record.
    masterListCheck: {
      outcome: { type: String, enum: Object.values(MATCH_OUTCOMES) },
      reasons: [{ type: String, enum: Object.values(MATCH_REASONS) }],
      candidateIds: [{ type: String, trim: true }],
      checkedAt: { type: Date },
    },
  },
  {
    timestamps: true,
    collection: "resident_verifications",
  }
);

ResidentVerificationSchema.index({ verificationStatus: 1, createdAt: -1 });
ResidentVerificationSchema.index({ user: 1, verificationStatus: 1 });
ResidentVerificationSchema.index({ idNumberHash: 1 }, { partialFilterExpression: { idNumberHash: { $gt: "" } } });

ResidentVerificationSchema.methods.toAdminSummary = function () {
  return {
    _id: this._id,
    user: this.user,
    idType: this.idType,
    idTypeName: this.idTypeName,
    hasIdDocument: Boolean(this.idFilePath),
    maskedIdNumber: this.idNumberLast4 ? `**** ${this.idNumberLast4}` : this.idNumber ? maskIdNumber(this.idNumber) : "",
    idMimeType: this.idMimeType,
    idFileSize: this.idFileSize,
    hasIdBackDocument: Boolean(this.idBackFilePath),
    idBackMimeType: this.idBackMimeType,
    idBackFileSize: this.idBackFileSize,
    idVerificationMode: this.idVerificationMode,
    idCheck: this.idCheck?.status ? this.idCheck : null,
    verificationStatus: this.verificationStatus,
    verifiedBy: this.verifiedBy,
    verifiedAt: this.verifiedAt,
    rejectionReason: this.rejectionReason,
    rejectionRemarks: this.rejectionRemarks,
    verificationMethod: this.verificationMethod,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

module.exports = mongoose.model("ResidentVerification", ResidentVerificationSchema);
