"use strict";

// Photo quality, the OCR read and the sealed token, on generated test IDs.
// Real sharp and Tesseract run here; nothing is faked. No real person's data.

const assert = require("assert");
const { idCardPhoto, asDataUri } = require("../fixtures/idCardImage");
const { checkPhoto } = require("../../services/idCheck/photoCheck");
const { open, seal } = require("../../services/idCheck/checkToken");
const { compareWithToken } = require("../../services/idCheck/idCompare");
const { hashIdNumber, lastFour } = require("../../services/idCheck/idNumberHash");
const { closeWorker } = require("../../services/idCheck/ocrEngine");

let failed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`  FAIL  ${name}: ${error.message}`);
  }
};

const photo = async (options) => asDataUri(await idCardPhoto(options));
const details = {
  firstName: "Testa",
  middleName: "Sample",
  lastName: "Example",
  suffix: "",
  birthDate: "1992-03-14",
};

const run = async () => {
  console.log("\nQuality");
  for (const [name, options, problem] of [
    ["a blurred photo is refused as blurry", { blur: 4 }, "blurry"],
    ["a dark photo is refused as dark", { brightness: 0.3 }, "dark"],
    ["an overexposed photo is refused", { brightness: 1.9 }, "overexposed"],
    ["a card cut off at the edge is refused as cropped", { crop: "right" }, "cropped"],
    ["a card far from the camera is refused as too far", { cardScale: 0.35 }, "too_far"],
  ]) {
    await check(name, async () => {
      const result = await checkPhoto({ side: "back", image: await photo(options) });
      assert.strictEqual(result.quality.status, "poor");
      assert.ok(result.quality.problems.includes(problem), result.quality.problems.join());
      assert.strictEqual(result.token, null);
    });
  }
  await check("a tiny photo is rejected as too small", async () => {
    const result = await checkPhoto({ side: "back", image: await photo({ scale: 0.3 }) });
    assert.deepStrictEqual(result.quality, { status: "rejected", problems: ["too_small"] });
  });
  await check("a file that is not an image is rejected as corrupted", async () => {
    const result = await checkPhoto({ side: "front", image: `data:image/jpeg;base64,${Buffer.from("not a photo").toString("base64")}` });
    assert.strictEqual(result.quality.status, "rejected");
    assert.deepStrictEqual(result.quality.problems, ["corrupted"]);
  });
  await check("a clean back is accepted without a read", async () => {
    const result = await checkPhoto({ side: "back", image: await photo({}) });
    assert.ok(["excellent", "acceptable"].includes(result.quality.status), result.quality.status);
    assert.strictEqual(result.read.status, "skipped");
    assert.ok(result.token);
  });

  console.log("\nRead and compare");
  const front = await checkPhoto({ side: "front", image: await photo({}) });
  await check("a clean front is read and fills the form fields", async () => {
    assert.strictEqual(front.read.status, "read");
    assert.strictEqual(front.read.fields.lastName, "EXAMPLE");
    assert.strictEqual(front.read.fields.birthDate, "1992-03-14");
    assert.strictEqual(front.read.fields.idType, "philsys");
    assert.strictEqual(front.read.fields.idNumber.replace(/\D/g, ""), "1234567890123456");
  });
  await check("matching details are verified from the token", async () => {
    assert.strictEqual(compareWithToken(details, front.token).status, "verified");
  });
  await check("a wrong last name fails and the ID number is never sent back", async () => {
    const result = compareWithToken({ ...details, lastName: "Sampleton" }, front.token);
    assert.strictEqual(result.status, "failed");
    const idNumber = result.fields.find((f) => f.field === "idNumber");
    assert.strictEqual(idNumber.result, "match");
    assert.strictEqual(idNumber.idValue, undefined);
  });

  console.log("\nToken");
  await check("a changed token is refused", async () => {
    const broken = `${front.token.slice(0, -4)}AAAA`;
    assert.strictEqual(open(broken), null);
    assert.throws(() => compareWithToken(details, broken), /expired/);
  });
  await check("an expired token is refused", async () => {
    assert.strictEqual(open(seal({ side: "front" }, Date.now() - 2 * 60 * 60 * 1000)), null);
  });
  await check("a back token cannot stand in for the front", async () => {
    const back = await checkPhoto({ side: "back", image: await photo({ blur: 1 }) });
    assert.throws(() => compareWithToken(details, back.token), /expired/);
  });

  console.log("\nID number storage");
  await check("the hash ignores separators and OCR look-alikes, and keeps types apart", async () => {
    assert.strictEqual(hashIdNumber("philsys", "1234-5678-9012-3456"), hashIdNumber("philsys", "1234 5678 9O12 3456"));
    assert.notStrictEqual(hashIdNumber("philsys", "1234567890123456"), hashIdNumber("umid", "1234567890123456"));
    assert.strictEqual(lastFour("1234-5678-9012-3456"), "3456");
  });
};

run()
  .catch((error) => {
    failed += 1;
    console.log(`  FAIL  run: ${error.stack}`);
  })
  .finally(async () => {
    await closeWorker();
    if (failed > 0) {
      console.log(`\n${failed} check(s) failed`);
      process.exit(1);
    }
    console.log("\nAll ID photo checks passed");
  });
