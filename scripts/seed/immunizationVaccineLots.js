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
  source: "Test stock (placeholder lots)",
  /** Delivery receipt or reference number, if any. */
  referenceNumber: "",
  // Placeholder lots added at kape's request on 2026-11-29 (no real boxes yet); replace with the
  // printed lots when real stock arrives.
  lots: {
    bcg: { lot: "BCG-2611", expires: "2027-11-30" },
    hepb: { lot: "HEPB-2611", expires: "2028-05-31" },
    penta: { lot: "PENTA-2611", expires: "2028-02-29" },
    opv: { lot: "OPV-2611", expires: "2027-09-30" },
    ipv: { lot: "IPV-2611", expires: "2028-08-31" },
    pcv: { lot: "PCV-2611", expires: "2028-06-30" },
    mmr: { lot: "MMR-2611", expires: "2027-12-31" },
  },
};
