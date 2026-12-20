// Runs tesseract.js over the synthetic scans and writes the words with their boxes.
// Needs tesseract.js 6 and its data (see README.md). Not part of the app.
//
//   node ocr_run.mjs --manifest M.json --images DIR --out OUT.json --data DATA_DIR
//        [--langs match|eng|multi] [--scale 1] [--psm 3] [--param k=v ...] [--limit N]
import { createWorker } from "tesseract.js";
import { readFileSync, writeFileSync } from "node:fs";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i < 0 ? d : process.argv[i + 1];
};
const manifest = JSON.parse(readFileSync(arg("manifest"), "utf8"));
const images = arg("images");
const data = arg("data");
const gz = arg("gzip", "0") === "1";
const mode = arg("langs", "match");
const scale = Number(arg("scale", "1"));
const psm = arg("psm", "3");
// Extra tesseract parameters, e.g. --param thresholding_method=2
const extra = Object.fromEntries(
  process.argv.flatMap((a, i) => (a === "--param" ? [process.argv[i + 1].split("=")] : [])),
);
const limit = Number(arg("limit", manifest.length));
const LANG = { en: "eng", es: "spa", de: "deu", fr: "fra" };
const workers = new Map();

async function workerFor(langs) {
  let w = workers.get(langs);
  if (!w) {
    w = await createWorker(langs, 1, { langPath: data, gzip: gz, cacheMethod: "none" });
    await w.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: "0", ...extra });
    workers.set(langs, w);
  }
  return w;
}

const out = {};
let totalMs = 0;
for (const item of manifest.slice(0, limit)) {
  const langs = mode === "match" ? LANG[item.lang] : mode === "eng" ? "eng" : "eng+spa+deu+fra";
  const worker = await workerFor(langs);
  const bytes = readFileSync(`${images}/${item.image}`);
  const t0 = performance.now();
  const { data: result } = await worker.recognize(bytes, {}, { blocks: true });
  const ms = performance.now() - t0;
  totalMs += ms;
  let text = "";
  const words = [];
  for (const block of result.blocks ?? [])
    for (const para of block.paragraphs)
      for (const line of para.lines) {
        let first = true;
        for (const w of line.words) {
          if (w.text.trim() === "") continue;
          if (!first) text += " ";
          first = false;
          words.push({
            s: text.length,
            e: text.length + w.text.length,
            t: w.text,
            c: w.confidence,
            b: [w.bbox.x0 / scale, w.bbox.y0 / scale, w.bbox.x1 / scale, w.bbox.y1 / scale],
          });
          text += w.text;
        }
        text += "\n";
      }
  out[item.image] = { text, words, ms: Math.round(ms) };
}
for (const w of workers.values()) await w.terminate();
writeFileSync(
  arg("out"),
  JSON.stringify({
    config: { data, mode, scale, psm },
    meanMs: totalMs / Math.min(limit, manifest.length),
    pages: out,
  }),
);
console.error(
  `pages ${Object.keys(out).length}, mean ${Math.round(totalMs / Object.keys(out).length)} ms/page`,
);
