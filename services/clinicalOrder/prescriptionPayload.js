"use strict";

// Reads a prescription from a request: the medicine lines and the care team
// note. Nothing here suggests or checks a medicine or a dose; the prescriber
// decides, the server only checks that each line is complete and in bounds.

const { LIMITS, MEDICATION_ROUTES } = require("../../config/clinicalOrders");
const { isPlainObject, createErrors, readText, readRequestKey } = require("./payloadReader");

const readQuantity = (source, errorKey, errors) => {
  const raw = source.quantity;
  if (raw === undefined || raw === null || raw === "") return null;
  const quantity = Number(raw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > LIMITS.quantity) {
    errors.add(errorKey, `Enter the quantity as a whole number from 1 to ${LIMITS.quantity.toLocaleString("en-US")}.`);
    return null;
  }
  return quantity;
};

const readRoute = (source, prefix, errors) => {
  const route = typeof source.route === "string" ? source.route.trim().toLowerCase() : "";
  if (!MEDICATION_ROUTES.includes(route)) {
    errors.add(`${prefix}.route`, "Choose how the medicine is taken.");
    return { route: "", routeOther: "" };
  }
  if (route !== "other") return { route, routeOther: "" };
  const routeOther = readText(source, "routeOther", { label: "how the medicine is taken", max: LIMITS.routeOther, required: true, errorKey: `${prefix}.routeOther` }, errors);
  return { route, routeOther };
};

const readItem = (raw, index, errors) => {
  const prefix = `items.${index}`;
  if (!isPlainObject(raw)) {
    errors.add(prefix, `Medicine ${index + 1} is incomplete. Fill in its details or remove it.`);
    return null;
  }
  const text = (key, label, max, required = false) =>
    readText(raw, key, { label, max, required, errorKey: `${prefix}.${key}` }, errors);

  const quantity = readQuantity(raw, `${prefix}.quantity`, errors);
  const quantityUnit = text("quantityUnit", "the quantity unit", LIMITS.quantityUnit);
  return {
    genericName: text("genericName", "the generic name", LIMITS.genericName, true),
    brandName: text("brandName", "the brand name", LIMITS.brandName),
    strength: text("strength", "the strength", LIMITS.strength),
    dose: text("dose", "the dose", LIMITS.dose, true),
    ...readRoute(raw, prefix, errors),
    frequency: text("frequency", "how often to take it", LIMITS.frequency, true),
    duration: text("duration", "how long to take it", LIMITS.duration),
    quantity,
    quantityUnit: quantity === null ? "" : quantityUnit,
    instructions: text("instructions", "the instructions", LIMITS.instructions),
  };
};

const readItems = (rawItems, errors) => {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    errors.add("items", "Add at least one medicine.");
    return [];
  }
  if (rawItems.length > LIMITS.items) {
    errors.add("items", `A prescription holds up to ${LIMITS.items} medicines. Start a second prescription for the rest.`);
    return [];
  }
  return rawItems.map((raw, index) => readItem(raw, index, errors));
};

/** The editable part of a prescription: medicine lines, the care team note and the retry key. */
const readPrescription = (body) => {
  const source = isPlainObject(body) ? body : {};
  const errors = createErrors();
  const items = readItems(source.items, errors);
  const notes = readText(source, "notes", { label: "the care team note", max: LIMITS.notes }, errors);
  errors.throwIfAny();
  return { items, notes, requestKey: readRequestKey(source) };
};

module.exports = { readPrescription };
