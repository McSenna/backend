"use strict";
// The real lots to receive, one per routine vaccine, 50 doses each (kape, 2026-11-26).
// Copy each lot number and expiry date exactly as printed on the vaccine box: every dose a
// midwife gives from this stock records this lot number on the baby's record, so a made-up
// value would break tracing if a baby has a reaction. The script refuses to write while any
// lot or expiry below is blank.

module.exports = {
  /** Day the stock arrived, YYYY-MM-DD. Blank means today. */
  receivedOn: "",
  /** Who supplied it, as shown on the delivery papers (for example "DOH Regional Office V"). */
  source: "",
  /** Delivery receipt or reference number, if any. */
  referenceNumber: "",
  lots: {
    bcg: { lot: "", expires: "" },
    hepb: { lot: "", expires: "" },
    penta: { lot: "", expires: "" },
    opv: { lot: "", expires: "" },
    ipv: { lot: "", expires: "" },
    pcv: { lot: "", expires: "" },
    mmr: { lot: "", expires: "" },
  },
};
