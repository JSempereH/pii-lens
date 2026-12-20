// Runs in a test-only page (no app code, no CSP). Renders the original PDF and the redacted
// output with pdf.js at the same scale the app rasterizes with, then compares them pixel by pixel.
//
//   leaked:  pixels that are red in the original (a value that must be hidden) and not black in
//            the output. Must be 0.
//   red:     red pixels anywhere in the output. Must be 0 (catches a shifted page as well).
//   hidden:  blue pixels (ordinary text) in the original that are black in the output. Expected
//            to be small: boxes widen to whole words and add one character of padding. JPEG
//            colour subsampling darkens thin blue strokes, so this is an upper bound.
//   boxed:   white background pixels that are black in the output: the footprint of the boxes.
//            A page with no values must have none.
import * as pdfjs from "./pdf.min.mjs";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("./pdf.worker.min.mjs", import.meta.url).href;

const SCALE = 2;

async function render(url) {
  const data = new Uint8Array(await (await fetch(url)).arrayBuffer());
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true });
  const doc = await task.promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const viewport = page.getViewport({ scale: SCALE });
      const canvas = document.createElement("canvas");
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, viewport }).promise;
      pages.push(canvas);
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

const isRed = (r, g, b) => r > 140 && r - Math.max(g, b) > 70;
const isBlue = (r, g, b) => b > 110 && b - Math.max(r, g) > 60;
const isWhite = (r, g, b) => Math.min(r, g, b) > 235;
// Covered by a box: near black in every channel (red and blue text are dark but not black).
const isBlack = (r, g, b) => Math.max(r, g, b) < 80;

function compare(before, after) {
  const w = Math.min(before.width, after.width);
  const h = Math.min(before.height, after.height);
  const a = before.getContext("2d").getImageData(0, 0, w, h).data;
  const b = after.getContext("2d").getImageData(0, 0, w, h).data;
  const leakedAt = [];
  const hiddenAt = [];
  let secret = 0;
  let leaked = 0;
  let red = 0;
  let text = 0;
  let hidden = 0;
  let boxed = 0;
  for (let i = 0; i < w * h; i++) {
    const k = i * 4;
    const [r0, g0, b0] = [a[k], a[k + 1], a[k + 2]];
    const [r1, g1, b1] = [b[k], b[k + 1], b[k + 2]];
    if (isRed(r1, g1, b1)) red++;
    if (isRed(r0, g0, b0)) {
      secret++;
      if (!isBlack(r1, g1, b1)) {
        leaked++;
        leakedAt.push(i);
      }
    } else if (isWhite(r0, g0, b0)) {
      if (isBlack(r1, g1, b1)) boxed++;
    } else if (isBlue(r0, g0, b0)) {
      text++;
      if (isBlack(r1, g1, b1)) {
        hidden++;
        hiddenAt.push(i);
      }
    }
  }
  return { w, h, secret, leaked, red, text, hidden, boxed, leakedAt, hiddenAt };
}

/** Three panels side by side at half size: original, output, and what went wrong. */
function composite(before, after, c) {
  const pw = Math.ceil(c.w / 2);
  const ph = Math.ceil(c.h / 2);
  const gap = 12;
  const out = document.createElement("canvas");
  out.width = pw * 3 + gap * 2;
  out.height = ph;
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#808080";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.drawImage(before, 0, 0, c.w, c.h, 0, 0, pw, ph);
  ctx.drawImage(after, 0, 0, c.w, c.h, pw + gap, 0, pw, ph);
  // Third panel: the output faded, ordinary text hidden by a box in orange, leaks in magenta.
  const x0 = 2 * (pw + gap);
  ctx.drawImage(after, 0, 0, c.w, c.h, x0, 0, pw, ph);
  ctx.fillStyle = "rgba(255,255,255,0.75)";
  ctx.fillRect(x0, 0, pw, ph);
  ctx.fillStyle = "#ff9900";
  for (const i of c.hiddenAt) ctx.fillRect(x0 + (i % c.w) / 2, Math.floor(i / c.w) / 2, 1, 1);
  ctx.fillStyle = "#ff00ff";
  // Leaks are drawn large so a single pixel is visible.
  for (const i of c.leakedAt)
    ctx.fillRect(x0 + (i % c.w) / 2 - 2, Math.floor(i / c.w) / 2 - 2, 5, 5);
  return out.toDataURL("image/png");
}

globalThis.pdfOracle = {
  async compare(originalUrl, outputUrl) {
    const before = await render(originalUrl);
    const after = await render(outputUrl);
    const pages = [];
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      const b = before[i];
      const a = after[i];
      if (!b || !a) {
        pages.push({ missing: true });
        continue;
      }
      const c = compare(b, a);
      pages.push({
        width: c.w,
        height: c.h,
        sizeBefore: [b.width, b.height],
        sizeAfter: [a.width, a.height],
        secret: c.secret,
        leaked: c.leaked,
        red: c.red,
        text: c.text,
        hidden: c.hidden,
        boxed: c.boxed,
        png: composite(b, a, c),
      });
    }
    return { pagesBefore: before.length, pagesAfter: after.length, pages };
  },
};
