"use strict";
// Adds the seven routine vaccines, 50 doses each, from scripts/seed/immunizationVaccineLots.js.
//   node scripts/addImmunizationVaccines.js           dry run: checks the lots and shows the plan
//   node scripts/addImmunizationVaccines.js --apply   writes to the database in MONGO_URI
// Local development and the deployed app share one database, so --apply changes live stock.
require("dotenv").config();

const mongoose = require("mongoose");
const connectDB = require("../config/db");
const lotsFile = require("./seed/immunizationVaccineLots");
const { addVaccineStock, lotProblems } = require("../services/immunization/vaccineStockSeed");

(async () => {
  const apply = process.argv.includes("--apply");
  const problems = lotProblems(lotsFile);
  if (problems.length) {
    console.log("Fill in scripts/seed/immunizationVaccineLots.js first:");
    problems.forEach((problem) => console.log(`  - ${problem}`));
    process.exitCode = 1;
    return;
  }
  try {
    await connectDB();
    const result = await addVaccineStock(lotsFile, { apply });
    result.lines.forEach((line) => console.log(line));
    console.log(apply ? "Done." : "Dry run only. Re-run with --apply to write.");
  } catch (error) {
    console.error("Adding vaccine stock failed:", error.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
