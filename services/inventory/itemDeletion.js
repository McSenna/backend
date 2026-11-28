"use strict";

const { STOCK_ITEM_CODES } = require("../../config/immunizationVisit");

const VACCINE_DELETE_MESSAGE = "Vaccines cannot be deleted. Midwives give immunization doses from this stock, so it stays in the inventory.";

// Read on every call: STOCK_ITEM_CODES is not frozen, and integration tests point it at their own items.
const linkedVaccineCodes = () => new Set(Object.values(STOCK_ITEM_CODES).flat());

/**
 * Vaccines stay (kape, 2026-11-29). The item code check also covers a vaccine item whose category
 * was edited to something else, since the immunization screen finds its stock by code.
 */
const isDeletable = (item) => item.category !== "vaccine" && !linkedVaccineCodes().has(item.itemCode);

module.exports = { isDeletable, VACCINE_DELETE_MESSAGE };
