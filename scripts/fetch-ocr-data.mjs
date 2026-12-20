// Downloads the OCR language data into public/ocr/lang and checks every file against a pinned
// SHA-256, the same way the NER model is pinned. Files already present and correct are kept.
// Source: tesseract-ocr/tessdata_fast (Apache-2.0), at a fixed commit.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const COMMIT = "87416418657359cb625c412a48b6e1d6d41c29bd";
const FILES = {
  eng: "7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2",
  spa: "6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464",
  deu: "19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d",
  fra: "ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca",
};
const dir = join(import.meta.dirname, "..", "public", "ocr", "lang");
mkdirSync(dir, { recursive: true });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

for (const [lang, expected] of Object.entries(FILES)) {
  const path = join(dir, `${lang}.traineddata`);
  if (existsSync(path) && sha(readFileSync(path)) === expected) continue;
  const url = `https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/${COMMIT}/${lang}.traineddata`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not download ${url}: ${String(response.status)}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (sha(bytes) !== expected)
    throw new Error(`${lang}.traineddata does not match its pinned SHA-256`);
  writeFileSync(path, bytes);
  console.log(`OCR data: ${lang} downloaded and verified`);
}
