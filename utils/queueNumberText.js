"use strict";

/** 7 as "Q007", the form residents and staff see. */
const queueNumberText = (value) => `Q${String(value).padStart(3, "0")}`;

module.exports = { queueNumberText };
