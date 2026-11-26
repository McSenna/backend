"use strict";
// The editable state of one baby's immunization record, and the plain-text change list written to
// the edit log. The wording matches the app's preview (features/immunization/record/edit/changeList.ts).
const DAY_FORMAT = { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" };
const SHORT_FORMAT = { month: "short", day: "numeric", timeZone: "UTC" };
const DOSE_FIELDS = ["date", "time", "where", "facility", "proof", "lot", "site", "reaction"];
const FIELD_WORDS = { time: "time", where: "place", facility: "place", proof: "proof", lot: "batch", site: "site", reaction: "reaction" };

const dayOf = (day) => new Date(`${day}T00:00:00.000Z`);
const longDay = (day) => dayOf(day).toLocaleDateString("en-US", DAY_FORMAT);
const shortDay = (day, withYear) => dayOf(day).toLocaleDateString("en-US", withYear ? { ...SHORT_FORMAT, year: "numeric" } : SHORT_FORMAT);
const sexWord = (sex) => (sex === "female" ? "Girl" : sex === "male" ? "Boy" : "Not recorded");

/** A given dose as the editor sees it. Blank values are empty strings so two states compare simply. */
const storedDoseState = (row) => ({
  date: row.administeredOn || "",
  time: row.administeredAt || "",
  where: row.historical ? "elsewhere" : "here",
  facility: row.facility || "",
  proof: row.historicalProof || "",
  lot: row.lotNumber || "",
  site: row.site || "",
  reaction: row.immediateReaction || "",
});

const givenDoses = (rows) =>
  Object.fromEntries(rows.filter((row) => row.state === "administered" && row.administeredOn).map((row) => [row.doseKey, storedDoseState(row)]));

const babyState = (baby) => ({ name: baby.name, sex: baby.sex ?? null, dateOfBirth: baby.dateOfBirth });

const changedFields = (before, after) => DOSE_FIELDS.filter((field) => (before[field] ?? "") !== (after[field] ?? ""));

/** Each scheduled dose in table order (slot, then vaccine), with the name the change list uses. */
const doseOrder = (schedule) => {
  const slotIndex = new Map(schedule.slots.map((slot, index) => [slot.key, index]));
  return schedule.vaccines
    .flatMap((vaccine, vaccineIndex) =>
      vaccine.doses.map((dose, index) => ({
        key: dose.key,
        name: `${vaccine.shortName || vaccine.name}${vaccine.doses.length > 1 ? ` ${index + 1}` : ""}`,
        order: [slotIndex.get(dose.slot) ?? 0, vaccineIndex],
      })),
    )
    .sort((a, b) => a.order[0] - b.order[0] || a.order[1] - b.order[1]);
};

const doseChangeLine = (name, before, after) => {
  if (!before && after) return `Added ${name}, given ${longDay(after.date)}${after.where === "elsewhere" && after.facility ? ` at ${after.facility}` : ""}`;
  if (before && !after) return `Removed ${name} (was ${longDay(before.date)})`;
  if (!before || !after) return null;
  const fields = changedFields(before, after);
  if (!fields.length) return null;
  const withYear = before.date.slice(0, 4) !== after.date.slice(0, 4);
  const parts = fields.includes("date") ? [`date ${shortDay(before.date, withYear)} → ${shortDay(after.date, withYear)}`] : [];
  const words = [...new Set(fields.filter((field) => field !== "date").map((field) => FIELD_WORDS[field]))];
  return `Changed ${name}: ${[...parts, ...words].join(", ")}`;
};

/** The change list and the before/after of only what changed. Empty `changes` means nothing changed. */
const describeChanges = ({ schedule, before, after }) => {
  const changes = [];
  const diff = { before: { baby: {}, doses: {} }, after: { baby: {}, doses: {} } };
  const baby = (field, line) => {
    if ((before.baby[field] ?? null) === (after.baby[field] ?? null)) return;
    changes.push(line);
    diff.before.baby[field] = before.baby[field] ?? null;
    diff.after.baby[field] = after.baby[field] ?? null;
  };
  baby("name", `Name: ${before.baby.name} → ${after.baby.name}`);
  baby("sex", `Sex: ${sexWord(before.baby.sex)} → ${sexWord(after.baby.sex)}`);
  baby("dateOfBirth", `Date of birth: ${longDay(before.baby.dateOfBirth)} → ${longDay(after.baby.dateOfBirth)}`);
  for (const { key, name } of doseOrder(schedule)) {
    const line = doseChangeLine(name, before.doses[key] ?? null, after.doses[key] ?? null);
    if (!line) continue;
    changes.push(line);
    diff.before.doses[key] = before.doses[key] ?? null;
    diff.after.doses[key] = after.doses[key] ?? null;
  }
  return { changes, diff };
};

module.exports = { storedDoseState, givenDoses, babyState, describeChanges, doseOrder, longDay };
