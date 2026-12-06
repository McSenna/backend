"use strict";

// Measurements on a greyscale pixel grid { width, height, data }. Pure: no I/O.

const GRID = 16;
const BUSY_CELL = 0.04;

/** Laplacian of every interior pixel; borders stay 0. */
const laplacian = ({ width, height, data }) => {
  const out = new Int16Array(width * height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      out[i] = 4 * data[i] - data[i - 1] - data[i + 1] - data[i - width] - data[i + width];
    }
  }
  return out;
};

/**
 * What counts as a strong edge, from the photo's own contrast: a quarter of the
 * 99th percentile of |Laplacian|, so dim and bright photos are judged alike.
 */
const edgeThreshold = (lap) => {
  const histogram = new Uint32Array(1021);
  for (const value of lap) histogram[Math.min(1020, Math.abs(value))] += 1;
  let seen = 0;
  const target = lap.length * 0.99;
  for (let level = 0; level < histogram.length; level += 1) {
    seen += histogram[level];
    if (seen >= target) return Math.min(60, Math.max(12, Math.round(level / 4)));
  }
  return 60;
};

/** Mean brightness and the shares of blown-out and near-black pixels. */
const lightStats = ({ data }) => {
  let sum = 0;
  let clipped = 0;
  let crushed = 0;
  for (const value of data) {
    sum += value;
    if (value >= 250) clipped += 1;
    if (value <= 15) crushed += 1;
  }
  return { mean: sum / data.length, clippedShare: clipped / data.length, crushedShare: crushed / data.length };
};

/** The box around the busy grid cells: where the ID's print and edges are. */
const contentBox = (lap, width, height, edge) => {
  const cellW = Math.ceil(width / GRID);
  const cellH = Math.ceil(height / GRID);
  let box = null;
  for (let gy = 0; gy < GRID; gy += 1) {
    for (let gx = 0; gx < GRID; gx += 1) {
      let edges = 0;
      let count = 0;
      for (let y = gy * cellH; y < Math.min(height, (gy + 1) * cellH); y += 1) {
        for (let x = gx * cellW; x < Math.min(width, (gx + 1) * cellW); x += 1) {
          count += 1;
          if (Math.abs(lap[y * width + x]) > edge) edges += 1;
        }
      }
      if (count === 0 || edges / count < BUSY_CELL) continue;
      box = box ?? { x0: gx, y0: gy, x1: gx, y1: gy };
      box = { x0: Math.min(box.x0, gx), y0: Math.min(box.y0, gy), x1: Math.max(box.x1, gx), y1: Math.max(box.y1, gy) };
    }
  }
  if (!box) return { share: 0, x0: 0, y0: 0, x1: width, y1: height };
  return {
    share: ((box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1)) / (GRID * GRID),
    x0: box.x0 * cellW,
    y0: box.y0 * cellH,
    x1: Math.min(width, (box.x1 + 1) * cellW),
    y1: Math.min(height, (box.y1 + 1) * cellH),
  };
};

/** Variance of the Laplacian inside a box: low when the print is soft (blur). */
const sharpness = (lap, width, box) => {
  let sum = 0;
  let sumSq = 0;
  let n = 0;
  for (let y = Math.max(1, box.y0); y < box.y1 - 1; y += 1) {
    for (let x = Math.max(1, box.x0); x < box.x1 - 1; x += 1) {
      const v = lap[y * width + x];
      sum += v;
      sumSq += v * v;
      n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
};

/**
 * Print cut off at an edge of the photo. Each row (top and bottom strips) or
 * column (left and right) is scored; rows that are almost all edge are the ID's
 * own straight border and are skipped, so only broken print counts.
 */
const borderEdgeShare = (lap, width, height, edge) => {
  const stripY = Math.max(4, Math.round(height * 0.02));
  const stripX = Math.max(4, Math.round(width * 0.02));
  const share = (positions, length, at) => {
    const kept = [];
    for (const p of positions) {
      let edges = 0;
      for (let q = 0; q < length; q += 1) if (Math.abs(lap[at(p, q)]) > edge) edges += 1;
      if (edges / length <= 0.5) kept.push(edges / length);
    }
    return kept.length ? kept.reduce((a, b) => a + b, 0) / kept.length : 0;
  };
  const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  return Math.max(
    share(range(1, stripY), width, (y, x) => y * width + x),
    share(range(height - stripY, height - 1), width, (y, x) => y * width + x),
    share(range(1, stripX), height, (x, y) => y * width + x),
    share(range(width - stripX, width - 1), height, (x, y) => y * width + x)
  );
};

module.exports = { edgeThreshold, laplacian, lightStats, contentBox, sharpness, borderEdgeShare };
