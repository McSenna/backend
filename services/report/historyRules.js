"use strict";

/**
 * Who was in charge of an appointment, and of a day, from what the app already
 * stores. There is no "in charge" field: these rules read the staff references
 * every appointment carries, most direct first.
 *
 * - completed: `completedBy`, the staff member who completed the visit;
 * - scheduled: `assignedBy`, the staff member who gave it its slot (the resident
 *   app shows the same person as "assigned to");
 * - mission: the doctor or admin who set up the medical mission day it sits on.
 *
 * Rows here are plain objects whose references are already replaced by
 * `{ _id, fullname, role }` people, or null. Pure, so the unit tests load it.
 */

const BASES = ["completed", "scheduled", "mission"];

// A cancelled or declined visit did not happen, so whoever scheduled it was not
// necessarily working that day. Such rows only name the day's staff when the
// day has nothing else.
const NOT_HELD = new Set(["cancelled", "declined"]);

const personOf = (value) => {
  if (!value || typeof value !== "object" || !value._id) return null;
  const name = typeof value.fullname === "string" ? value.fullname.trim() : "";
  if (!name) return null;
  return { id: String(value._id), name, role: typeof value.role === "string" ? value.role : "" };
};

/** The person in charge of one appointment and why, or null when no staff reference is stored. */
const inChargeOf = (row) => {
  const candidates = [row.completedBy, row.assignedBy, row.missionCreatedBy];
  for (let index = 0; index < candidates.length; index += 1) {
    const person = personOf(candidates[index]);
    if (person) return { ...person, basis: BASES[index] };
  }
  return null;
};

const tally = (rows) => {
  const people = new Map();
  rows.forEach((row) => {
    const person = inChargeOf(row);
    if (!person) return;
    const seen = people.get(person.id);
    people.set(person.id, { id: person.id, name: person.name, role: person.role, count: (seen?.count ?? 0) + 1 });
  });
  // Most appointments first, then by name, so the order is stable across reloads.
  return [...people.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

/** Everyone in charge on one day, busiest first. Empty when the day names no staff at all. */
const dayInChargeOf = (rows) => {
  const held = tally(rows.filter((row) => !NOT_HELD.has(row.status)));
  return held.length > 0 ? held : tally(rows);
};

/**
 * The patient as the report names them. An immunization visit is for the child
 * on the parent's account, so the child is the patient and the parent is named
 * beside them. Contact details never leave the server.
 */
const patientOf = (row) => {
  const account = personOf(row.resident);
  const child = typeof row.childName === "string" ? row.childName.trim() : "";
  if (child) return { name: child, accountHolder: account?.name ?? null };
  return { name: account?.name ?? null, accountHolder: null };
};

module.exports = { inChargeOf, dayInChargeOf, patientOf, NOT_HELD };
