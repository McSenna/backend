"use strict";

// One shared Tesseract worker. The server has 512 MB, so reads run one at a
// time, a long queue is refused, and an idle worker is closed to free memory.
// Language data is read from the installed @tesseract.js-data/eng package: the
// server never downloads it, and photos never leave this process.

const { createWorker } = require("tesseract.js");
const engData = require("@tesseract.js-data/eng");
const logger = require("../../utils/logger");
const { ID_OCR_RULES } = require("../../config/idCheck");

class OcrBusyError extends Error {
  constructor() {
    super("The ID reader is busy.");
    this.name = "OcrBusyError";
  }
}

class OcrTimeoutError extends Error {
  constructor() {
    super("Reading the ID took too long.");
    this.name = "OcrTimeoutError";
  }
}

let workerPromise = null;
let idleTimer = null;
let queued = 0;
let chain = Promise.resolve();

const getWorker = () => {
  if (!workerPromise) {
    workerPromise = createWorker(engData.code, 1, { langPath: engData.langPath, gzip: engData.gzip, cacheMethod: "none" }).catch((error) => {
      workerPromise = null;
      throw error;
    });
  }
  return workerPromise;
};

const closeWorker = async () => {
  const pending = workerPromise;
  workerPromise = null;
  if (!pending) return;
  try {
    await (await pending).terminate();
  } catch (error) {
    logger.warn("Could not close the ID reader", { errorName: error?.name });
  }
};

const scheduleIdleClose = () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (queued === 0) void closeWorker();
  }, ID_OCR_RULES.idleCloseMs);
  idleTimer.unref?.();
};

const withTimeout = (promise) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new OcrTimeoutError()), ID_OCR_RULES.timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const toLines = (data) =>
  (data.blocks ?? []).flatMap((block) =>
    block.paragraphs.flatMap((paragraph) =>
      paragraph.lines.map((line) => ({
        text: line.text.trim(),
        confidence: line.confidence,
        words: line.words.map((word) => ({ text: word.text, confidence: word.confidence, bbox: word.bbox })),
      }))
    )
  );

const runRead = async (image) => {
  const worker = await getWorker();
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  const lines = toLines(data).filter((line) => line.text.length > 0);
  const words = lines.flatMap((line) => line.words);
  return { lines, wordCount: words.length, confidence: (data.confidence ?? 0) / 100 };
};

/**
 * Reads the text on an image buffer. Rejects with OcrBusyError when too many
 * reads are waiting, and OcrTimeoutError when one runs too long. A timed-out
 * worker is closed so the next read starts clean.
 */
const readText = (image) => {
  if (queued >= ID_OCR_RULES.maxQueued) return Promise.reject(new OcrBusyError());
  queued += 1;
  const job = chain.then(() => withTimeout(runRead(image)));
  chain = job.catch(() => undefined);
  return job
    .catch(async (error) => {
      if (error instanceof OcrTimeoutError) await closeWorker();
      throw error;
    })
    .finally(() => {
      queued -= 1;
      scheduleIdleClose();
    });
};

module.exports = { readText, closeWorker, OcrBusyError, OcrTimeoutError };
