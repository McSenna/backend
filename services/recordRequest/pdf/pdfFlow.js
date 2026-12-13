"use strict";

// Flowing text layout over pdfPrimitives: blocks go down the page and a new page
// starts when the next line would cross the bottom margin. Every page gets the
// same confidentiality footer with "Page X of Y".

const { PAGE, wrapText, textWidth, createCanvas, assemblePdf } = require("./pdfPrimitives");

const COLORS = Object.freeze({ ink: "#17213F", muted: "#5B6478", line: "#D5DCE8", accent: "#0A5CE0" });
const FOOTER_SPACE = 40;
const LABEL_WIDTH = 150;

const createFlow = ({ footer }) => {
  const pages = [];
  let canvas = null;
  let top = 0;
  const left = PAGE.margin;
  const width = PAGE.width - PAGE.margin * 2;
  const bottom = PAGE.height - PAGE.margin - FOOTER_SPACE;

  const newPage = () => {
    canvas = createCanvas();
    pages.push(canvas);
    top = PAGE.margin;
  };
  const ensure = (height) => {
    if (!canvas || top + height > bottom) newPage();
  };

  const lines = (value, { size = 10, bold = false, color = COLORS.ink, indent = 0, gap = 4 } = {}) => {
    const leading = size * 1.35;
    for (const line of wrapText(value, size, width - indent, bold)) {
      ensure(leading);
      top += leading;
      canvas.text(left + indent, top, size, line, { bold, color });
    }
    top += gap;
  };

  return {
    title: (value) => lines(value, { size: 18, bold: true, gap: 2 }),
    subtitle: (value) => lines(value, { size: 10, color: COLORS.muted, gap: 10 }),
    heading: (value) => {
      // Keep a heading with at least two lines of what follows it.
      ensure(48);
      top += 8;
      lines(value, { size: 12, bold: true, color: COLORS.accent, gap: 2 });
      canvas.line(left, top, left + width, top, COLORS.line);
      top += 6;
    },
    paragraph: (value, options) => lines(value, options),
    field: (label, value) => {
      const text = String(value ?? "").trim();
      if (!text) return;
      const size = 10;
      const leading = size * 1.35;
      const valueLines = wrapText(text, size, width - LABEL_WIDTH, false);
      valueLines.forEach((line, index) => {
        ensure(leading);
        top += leading;
        if (index === 0) canvas.text(left, top, size, label, { bold: true, color: COLORS.muted });
        canvas.text(left + LABEL_WIDTH, top, size, line, { color: COLORS.ink });
      });
      top += 3;
    },
    space: (points) => {
      top += points;
    },
    toBuffer: (documentTitle) => {
      if (!canvas) newPage();
      const total = pages.length;
      pages.forEach((page, index) => {
        const footerTop = PAGE.height - PAGE.margin + 8;
        page.line(left, footerTop - 16, left + width, footerTop - 16, COLORS.line);
        page.text(left, footerTop, 8, footer, { color: COLORS.muted });
        const pageText = `Page ${index + 1} of ${total}`;
        page.text(left + width - textWidth(pageText, 8), footerTop, 8, pageText, { color: COLORS.muted });
      });
      return assemblePdf(pages.map((page) => page.content()), documentTitle);
    },
  };
};

module.exports = { createFlow };
