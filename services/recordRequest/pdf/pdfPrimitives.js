"use strict";

// A dependency-free PDF 1.4 writer: the base fonts Helvetica and Helvetica-Bold
// in WinAnsi, text and lines only. Ported from the app's report writer
// (maslogCare/src/features/adminDashboard/appointmentsReport/pdf), which has
// been producing valid files since 2026-11-28.

const PAGE = Object.freeze({ width: 595, height: 842, margin: 48 });

// Glyph widths (1/1000 em) for codes 32 to 126, from Adobe's AFM files.
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];
const EXTRA = { 0x91: 222, 0x92: 222, 0x93: 333, 0x94: 333, 0x95: 350, 0x96: 556, 0x97: 1000, 0xb7: 278 };
const WIN_ANSI = { "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "·": 0xb7 };

const glyphWidth = (code, bold) => {
  if (code >= 32 && code <= 126) return (bold ? BOLD : REGULAR)[code - 32];
  return EXTRA[code] ?? 556;
};

/** WinAnsi bytes (one char per byte): known punctuation mapped, Latin-1 kept, anything else "?". */
const toWinAnsi = (value) =>
  [...String(value)]
    .map((char) => {
      const mapped = WIN_ANSI[char];
      if (mapped !== undefined) return String.fromCharCode(mapped);
      const code = char.charCodeAt(0);
      return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) ? char : "?";
    })
    .join("");

const pdfString = (value) => toWinAnsi(value).replace(/([\\()])/g, "\\$1");

const textWidth = (value, size, bold = false) =>
  ([...toWinAnsi(value)].reduce((sum, char) => sum + glyphWidth(char.charCodeAt(0), bold), 0) * size) / 1000;

/** Splits text into lines no wider than `width`, keeping the writer's own line breaks. */
const wrapText = (value, size, width, bold = false) => {
  const lines = [];
  for (const paragraph of String(value).replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= width) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      // A single word wider than the line is cut where it overflows.
      let rest = word;
      while (textWidth(rest, size, bold) > width) {
        let cut = rest.length - 1;
        while (cut > 1 && textWidth(rest.slice(0, cut), size, bold) > width) cut -= 1;
        lines.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      line = rest;
    }
    lines.push(line);
  }
  return lines;
};

const rgb = (hex) => {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((at) => (parseInt(value.slice(at, at + 2), 16) / 255).toFixed(3)).join(" ");
};
const n = (value) => value.toFixed(2);

/** One page's content stream, drawn in top-down coordinates. */
const createCanvas = () => {
  const ops = [];
  const y = (top) => n(PAGE.height - top);
  return {
    line: (x1, top1, x2, top2, color, lineWidth = 0.75) => {
      ops.push(`${rgb(color)} RG ${lineWidth} w ${n(x1)} ${y(top1)} m ${n(x2)} ${y(top2)} l S`);
    },
    text: (x, top, size, value, { bold = false, color }) => {
      ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${rgb(color)} rg ${n(x)} ${y(top)} Td (${pdfString(value)}) Tj ET`);
    },
    content: () => `${ops.join("\n")}\n`,
  };
};

/** Catalog, page tree, pages, the two base fonts and an Info dictionary, with a byte exact xref. */
const assemblePdf = (pages, title) => {
  const fontRegular = 3 + pages.length * 2;
  const fontBold = fontRegular + 1;
  const info = fontBold + 1;
  const kids = pages.map((_, index) => `${3 + index * 2} 0 R`).join(" ");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    ...pages.flatMap((stream, index) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 ${fontRegular} 0 R /F2 ${fontBold} 0 R >> >> /Contents ${4 + index * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    ]),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
    `<< /Title (${pdfString(title)}) /Producer (MaslogCare) >>`,
  ];

  let pdf = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("");
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
};

module.exports = { PAGE, wrapText, textWidth, createCanvas, assemblePdf, toWinAnsi };
