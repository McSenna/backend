"use strict";

// Draws a made-up Philippine ID photo for tests: a card with printed labels on a
// table-like background. Every name and number here is invented test data.

const sharp = require("sharp");

const TEST_PERSON = {
  lastName: "EXAMPLE",
  givenNames: "TESTA MARIE",
  middleName: "SAMPLE",
  birthDate: "MARCH 14, 1992",
  idNumber: "1234-5678-9012-3456",
  address: "PUROK 3, BARANGAY 61 MASLOG, LEGAZPI CITY",
};

const escape = (value) => String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;");

const cardSvg = (person, { width, height }) => {
  const rows = [
    ["REPUBLIKA NG PILIPINAS", 26, 700],
    ["Philippine Identification Card", 24, 400],
    [person.idNumber, 30, 700],
    ["Apelyido/Last Name", 20, 400],
    [person.lastName, 32, 700],
    ["Mga Pangalan/Given Names", 20, 400],
    [person.givenNames, 32, 700],
    ["Gitnang Apelyido/Middle Name", 20, 400],
    [person.middleName, 32, 700],
    ["Petsa ng Kapanganakan/Date of Birth", 20, 400],
    [person.birthDate, 30, 700],
    ["Tirahan/Address", 20, 400],
    [person.address, 22, 700],
  ];
  let y = 46;
  const text = rows
    .map(([value, size, weight]) => {
      y += size + 12;
      return `<text x="250" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="${size}" font-weight="${weight}" fill="#111">${escape(value)}</text>`;
    })
    .join("");
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
      `<rect x="0" y="0" width="${width}" height="${height}" rx="28" fill="#f4f1ea" stroke="#9aa3ad" stroke-width="3"/>` +
      `<rect x="40" y="120" width="180" height="230" fill="#c9cdd2"/>${text}</svg>`
  );
};

/**
 * Options: blur (sigma), brightness (multiplier), crop ("right" cuts the card's
 * right half off), scale (of the whole photo), cardScale (card size in the frame).
 */
const idCardPhoto = async (options = {}, person = TEST_PERSON) => {
  const { blur = 0, brightness = 1, crop = null, scale = 1, cardScale = 1 } = options;
  const card = { width: Math.round(1000 * cardScale), height: Math.round(720 * cardScale) };
  const canvas = { width: 1400, height: 1000 };
  const cardPng = await sharp(cardSvg(person, { width: 1000, height: 720 })).resize(card.width, card.height).png().toBuffer();
  const background = await sharp({
    create: { ...canvas, channels: 3, noise: { type: "gaussian", mean: 120, sigma: 18 } },
  })
    .blur(3)
    .png()
    .toBuffer();
  let photo = sharp(background).composite([
    { input: cardPng, left: Math.round((canvas.width - card.width) / 2), top: Math.round((canvas.height - card.height) / 2) },
  ]);
  photo = sharp(await photo.png().toBuffer());
  if (crop === "right") photo = photo.extract({ left: 0, top: 0, width: 820, height: canvas.height });
  if (blur > 0) photo = photo.blur(blur);
  if (brightness !== 1) photo = photo.linear(brightness, 0);
  if (scale !== 1) photo = photo.resize({ width: Math.round((crop ? 820 : canvas.width) * scale) });
  return photo.jpeg({ quality: 90 }).toBuffer();
};

const asDataUri = (buffer, mime = "image/jpeg") => `data:${mime};base64,${buffer.toString("base64")}`;

module.exports = { idCardPhoto, asDataUri, TEST_PERSON };
