"use strict";

// Replaces fetch for Brevo's send endpoint only, so tests drive the real mailer
// without any email leaving the machine. Every other fetch passes through.

const { PDFParse } = require("pdf-parse");

const BREVO_URL = "https://api.brevo.com/v3/smtp/email";

const createBrevoStub = () => {
  const original = global.fetch;
  const sends = [];
  let next = null;
  let counter = 0;

  global.fetch = async (url, options = {}) => {
    if (String(url) !== BREVO_URL) return original(url, options);
    const payload = JSON.parse(options.body);
    const plan = next;
    if (plan?.throwTimeout) {
      const error = new Error("The operation was aborted due to timeout");
      error.name = "TimeoutError";
      throw error;
    }
    if (plan?.status) {
      return new Response(JSON.stringify(plan.body ?? {}), { status: plan.status, headers: { "content-type": "application/json" } });
    }
    counter += 1;
    sends.push({ to: payload.to[0].email, subject: payload.subject, text: payload.textContent, attachments: payload.attachment ?? null });
    return new Response(JSON.stringify({ messageId: `<test-${counter}@brevo.test>` }), { status: 201, headers: { "content-type": "application/json" } });
  };

  return {
    sends,
    /** null: accept. { status, body }: refuse. { throwTimeout: true }: no answer. */
    respondWith: (plan) => {
      next = plan;
    },
    restore: () => {
      global.fetch = original;
    },
  };
};

/** All text of a base64 PDF, for checking what a released copy contains. */
const pdfTextOf = async (base64) => {
  const parser = new PDFParse({ data: new Uint8Array(Buffer.from(base64, "base64")) });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy();
  }
};

module.exports = { createBrevoStub, pdfTextOf };
