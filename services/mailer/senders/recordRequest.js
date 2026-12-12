"use strict";

// The email that carries an approved records copy. Subject, preview line and
// file name are deliberately plain: no service, diagnosis or record content,
// because inbox previews and notification banners show them to anyone nearby.

const { sendMail } = require("../mailService");

const sendRecordsCopyEmail = ({ to, fullname, reference, pdf }) =>
  sendMail({
    to,
    subject: "Your requested MaslogCare document",
    text: [
      `Hello ${fullname || "there"},`,
      "",
      "The document you requested from MaslogCare is attached as a PDF.",
      `Reference: ${reference}`,
      "",
      "It contains private health information. Keep it somewhere safe and share it only with people you choose.",
      "",
      "If you did not ask for this, do not open the file. Tell the Maslog Healthcare Center or email help@maslogcare.ph.",
    ].join("\n"),
    attachments: [{ name: `maslogcare-document-${reference}.pdf`, content: pdf }],
  });

module.exports = { sendRecordsCopyEmail };
