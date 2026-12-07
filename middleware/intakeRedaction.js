"use strict";

const { intakeForViewer } = require("../services/provider/intakeAccess");

// The keys appointment routes reply with. Listed here, not walked for, so a
// reply only changes where an appointment is known to be.
const APPOINTMENT_KEYS = ["appointment", "appointments"];

/**
 * Put on an appointment route whose reply can reach a doctor: the reply keeps
 * its shape, minus the reason and notes of doctor visits. The role is read when
 * the reply is sent, after auth has run.
 */
const redactIntakeForDoctors = (req, res, next) => {
  const send = res.json.bind(res);
  res.json = (body) => {
    if (req.user?.role !== "doctor" || !body || typeof body !== "object") return send(body);
    const shaped = { ...body };
    for (const key of APPOINTMENT_KEYS) {
      if (key in shaped) shaped[key] = intakeForViewer("doctor", shaped[key]);
    }
    return send(shaped);
  };
  next();
};

module.exports = { redactIntakeForDoctors };
