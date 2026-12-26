// Installs the desktop app's extended-detection model where the app looks for it.
//
//   node scripts/desktop-model.mjs              copy from the evaluation's folder
//   node scripts/desktop-model.mjs <dir>        copy from another folder
//   node scripts/desktop-model.mjs --download [dir]   download from PII_LENS_MODEL_URL first
//
// The source is a folder with model_quantized.onnx and tokenizer.json, by default the one the
// evaluation produced (eval/.model-cache/desktop/gliner-multi-pii-q8, see eval/comparison/README.md).
// Both files are checked against the hashes the app pins (desktop/app/src/main.rs) before they are
// copied. Only --download uses the network: it fetches the two files from the URL in PII_LENS_MODEL_URL
// into the source folder, and a file whose hash differs is deleted, not installed. The app itself
// never downloads anything. To produce the folder from the published model instead, see
// `make desktop-model-build`.
import { createHash } from "node:crypto";
import {
  copyFileSync,
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const root = resolve(import.meta.dirname, "..");
const defaultSource = join(root, "eval/.model-cache/desktop/gliner-multi-pii-q8");
const download = process.argv[2] === "--download";
const source = resolve((download ? process.argv[3] : process.argv[2]) ?? defaultSource);

// Where --download fetches the two files from: a folder URL (no trailing slash) that serves
// model_quantized.onnx and tokenizer.json, for example a GitHub release. No default is set until the
// model is published (desktop/README.md, "Publishing the model").
const RELEASE_URL = process.env.PII_LENS_MODEL_URL?.replace(/\/+$/, "");

// The pins live in the app; read them from there so there is one source of truth.
const main = readFileSync(join(root, "desktop/app/src/main.rs"), "utf8");
const pin = (name) => {
  const m = main.match(new RegExp(`const ${name}: &str = "([0-9a-f]{64})"`));
  if (!m) throw new Error(`${name} not found in desktop/app/src/main.rs`);
  return m[1];
};
const files = [
  ["model_quantized.onnx", pin("MODEL_SHA256")],
  ["tokenizer.json", pin("TOKENIZER_SHA256")],
];

// Tauri's app data folder on Linux: $XDG_DATA_HOME (or ~/.local/share) / <bundle identifier>.
const identifier = JSON.parse(
  readFileSync(join(root, "desktop/app/tauri.conf.json"), "utf8"),
).identifier;
const data = process.env.XDG_DATA_HOME || join(homedir(), ".local/share");
const target = join(data, identifier, "models/gliner-multi-pii-q8");

const sha256 = (path) =>
  new Promise((ok, fail) => {
    const h = createHash("sha256");
    createReadStream(path)
      .on("data", (d) => h.update(d))
      .on("end", () => ok(h.digest("hex")))
      .on("error", fail);
  });

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (download) {
  mkdirSync(source, { recursive: true });
  for (const [name, want] of files) {
    const path = join(source, name);
    if (existsSync(path) && (await sha256(path)) === want) {
      console.log(`Already here and verified: ${path}`);
      continue;
    }
    if (!RELEASE_URL) {
      fail(
        "--download needs PII_LENS_MODEL_URL (the folder URL that serves the two files). No release is published yet; see desktop/README.md.",
      );
    }
    const url = `${RELEASE_URL}/${name}`;
    console.log(`Downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok || !res.body) fail(`${url}: HTTP ${res.status}`);
    const part = `${path}.part`;
    await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
    const got = await sha256(part);
    if (got !== want) {
      rmSync(part);
      fail(`${url} does not match the pinned SHA-256 (expected ${want}, found ${got}). Deleted.`);
    }
    renameSync(part, path);
  }
}

for (const [name, want] of files) {
  const path = join(source, name);
  if (!existsSync(path)) {
    fail(
      `Missing ${path}.\nGet it with: make desktop-model-download (or make desktop-model-build)`,
    );
  }
  const got = await sha256(path);
  if (got !== want) {
    fail(`${path} does not match the pinned SHA-256 (expected ${want}, found ${got}).`);
  }
}
mkdirSync(target, { recursive: true });
for (const [name] of files) copyFileSync(join(source, name), join(target, name));
console.log(`Installed and verified: ${target}`);
