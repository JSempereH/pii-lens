import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { strFromU8, unzipSync, strToU8, zipSync } from "fflate";
import { SCAN_FIXTURES, scanPdf } from "../../e2e/pdf-visual/fixtures";
import { buildDocx, FIXTURE_SECRETS } from "../../src/core/docx/fixture";
import { buildTextPdf } from "../../src/core/pdf/fixture";

/**
 * The desktop app, end to end, on synthetic documents: the real window (WebKitGTK), the real native
 * model, the real export. The redacted file is then read back by OCR, because the app's own check
 * only proves that the output has no text layer, not that the black boxes cover the right places.
 *
 *   PII_LENS_DESKTOP_E2E=1        run at all (skipped otherwise)
 *   PII_LENS_E2E_MODEL=live       also test the optional browser model (downloads 138 MB)
 *   PII_LENS_WEBDRIVER            tauri-driver's address (default http://127.0.0.1:4444)
 *   PII_LENS_DESKTOP_BIN          the app binary (default desktop/target/release/pii-lens-desktop)
 *   PII_LENS_XDOTOOL              xdotool, to fill in the save dialog (default: xdotool on the PATH)
 */
const run = process.env.PII_LENS_DESKTOP_E2E === "1";
const W = process.env.PII_LENS_WEBDRIVER ?? "http://127.0.0.1:4444";
const ROOT = resolve(import.meta.dirname, "../..");
const BIN =
  process.env.PII_LENS_DESKTOP_BIN ?? join(ROOT, "desktop/target/release/pii-lens-desktop");
const XDOTOOL = process.env.PII_LENS_XDOTOOL ?? "xdotool";
const ELEMENT = "element-6066-11e4-a952-4a5e5b2c8c9e";
const dir = mkdtempSync(join(tmpdir(), "pii-lens-desktop-e2e-"));

// Synthetic, and chosen so that some values need the extended model: a name in lowercase and a
// street address, which the rules alone do not find.
const CLINIC = [
  [
    "Informe de alta",
    "Paciente: maria sanchez lopez",
    "Domicilio: calle Mayor 12, 28013 Madrid",
    "Correo: maria.example@example.org",
    "IBAN ES91 2100 0418 4502 0005 1332",
  ],
  ["Nothing personal on this second page"],
];
/** Pieces of each value that must not be readable in the output. */
const HIDDEN = ["maria", "sanchez", "lopez", "mayor", "28013", "example", "es91", "0418", "1332"];
/** Words that are not personal data and must stay readable (proves the OCR reads the page). */
const KEPT = ["informe", "paciente", "domicilio", "iban", "nothing", "personal"];

let session = "";

async function wd(method: string, path: string, body?: unknown): Promise<unknown> {
  // eslint-disable-next-line no-restricted-globals -- the local WebDriver server, not the app
  const res = await fetch(`${W}${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const json = (await res.json()) as { value: unknown };
  if (!res.ok) throw new Error(`${method} ${path}: ${JSON.stringify(json.value)}`);
  return json.value;
}
const s = (path: string) => `/session/${session}${path}`;
const exec = (script: string, args: unknown[] = []) =>
  wd("POST", s("/execute/sync"), { script, args });
type El = Record<string, string>;
const id = (el: El) => el[ELEMENT] ?? Object.values(el)[0];
const click = (el: El) => wd("POST", s(`/element/${id(el)}/click`), {});

async function until<T>(
  what: string,
  fn: () => Promise<T | null | undefined | false> | T | null | undefined | false,
  ms = 120_000,
) {
  const end = Date.now() + ms;
  let last: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      last = e;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  const why = last instanceof Error ? `: ${last.message}` : "";
  throw new Error(`timed out waiting for ${what}${why}`);
}

const text = (testid: string) =>
  exec(
    `return document.querySelector('[data-testid="${testid}"]')?.textContent ?? null`,
    [],
  ) as Promise<string | null>;
/** A button by its visible text, as a WebDriver element. */
const button = (re: RegExp) =>
  until(`button ${String(re)}`, async () => {
    const el = (await exec(
      `const re = new RegExp(arguments[0], "i");
       return [...document.querySelectorAll("button")].find((b) => re.test(b.textContent) && !b.disabled) ?? null;`,
      [re.source],
    )) as El | null;
    return el;
  });

async function setExtended(on: boolean): Promise<void> {
  // The switch only exists once the model is verified and loaded.
  const sw = (await until("extended detection ready", async () =>
    wd("POST", s("/element"), {
      using: "css selector",
      value: '[data-testid="extended-switch"]',
    }),
  )) as El;
  const checked = (await wd("GET", s(`/element/${id(sw)}/selected`))) as boolean;
  if (checked !== on) await click(sw);
  await until(`switch ${on ? "on" : "off"}`, async () =>
    ((await text("extended-panel")) ?? "").includes(on ? "On" : "Off"),
  );
}

/**
 * Starts from a clean page. A small model stored by an earlier run turns itself on some seconds later, and
 * the app then analyses again and withdraws what was accepted, so that has to be over first.
 */
async function reload(): Promise<void> {
  await wd("POST", s("/url"), { url: (await wd("GET", s("/url"))) as string });
  await until("the stored model, if any, to load", async () =>
    exec(
      `return caches.has("pii-lens-model-v1").then((stored) => {
         const panel = document.querySelector('[data-testid="model-panel"]');
         return panel !== null && (!stored || /Turn off|Try again/.test(panel.textContent));
       })`,
    ),
  );
}

/** Opens a PDF through the file input, as a user picking it would. */
async function open(path: string, name: string): Promise<void> {
  await reload();
  const input = (await until("file input", async () =>
    wd("POST", s("/element"), { using: "css selector", value: 'input[aria-label="Open a file"]' }),
  )) as El;
  await wd("POST", s(`/element/${id(input)}/value`), { text: path });
  await until(`${name} loaded`, async () => ((await text("document-panel")) ?? "").includes(name));
  // Wait until every detector has finished (the boxes stop changing).
  let previous = "";
  let stable = 0;
  await until("analysis settled", async () => {
    const boxes = JSON.stringify(await findingTypes());
    stable = boxes === previous && boxes !== "[]" ? stable + 1 : 0;
    previous = boxes;
    return stable >= 8;
  });
}

/** Highlights in the text view, which every kind of document has. */
const findingTypes = () =>
  exec(
    `return [...document.querySelectorAll('[data-testid="highlight"]')].map((b) => b.dataset.type)`,
  ) as Promise<string[]>;

const boxTypes = () =>
  exec(
    `return [...document.querySelectorAll('[data-testid="pdf-box"]')].map((b) => b.dataset.type).sort()`,
  ) as Promise<string[]>;

/**
 * Redacts, then saves through the system's GTK save dialog as a user would: the dialog opens with
 * its file name field focused, xdotool types the full path and presses Return. The bytes read back
 * are exactly what the app wrote to disk.
 */
async function redactAndSave(name: string): Promise<Buffer> {
  await click(await button(new RegExp(`redact as \\.${name.split(".").pop() ?? ""}`)));
  await until("verified redaction", async () =>
    ((await text("redaction-result")) ?? "").includes("Verified"),
  );
  await click(await button(new RegExp(`download ${name.replace(".", "\\.")}`)));
  return saveAs(name);
}

/** Answers the system's save dialog, which is open or about to be, and reads the file back. */
async function saveAs(name: string): Promise<Buffer> {
  const target = join(dir, `saved-${String(Date.now())}-${name}`);
  // Without a window manager the dialog does not take the keyboard focus by itself: give it.
  const xdo = (...args: string[]) => execFileSync(XDOTOOL, args, { encoding: "utf8" }).trim();
  const dialog = await until(
    "save dialog",
    () => {
      try {
        return xdo("search", "--onlyvisible", "--name", "[Ss]ave").split("\n").pop() ?? null;
      } catch {
        return null;
      }
    },
    30_000,
  );
  xdo("windowfocus", "--sync", dialog);
  await new Promise((r) => setTimeout(r, 500));
  execFileSync(XDOTOOL, ["key", "ctrl+a"]);
  execFileSync(XDOTOOL, ["type", "--delay", "20", target]);
  execFileSync(XDOTOOL, ["key", "Return"]);
  let size = -1;
  await until(
    "file written",
    () => {
      if (!existsSync(target)) return false;
      const now = readFileSync(target).length;
      const done = now > 0 && now === size;
      size = now;
      return done;
    },
    30_000,
  );
  return readFileSync(target);
}

/** The JPEG of each rebuilt page (the writer stores one per page, see src/core/pdf/writer.ts). */
function jpegs(pdf: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let at = 0;
  for (;;) {
    const start = pdf.indexOf(Buffer.from([0xff, 0xd8, 0xff]), at);
    if (start < 0) return out;
    const end = pdf.indexOf(Buffer.from("endstream"), start);
    out.push(
      pdf
        .subarray(start, end)
        .subarray(0, pdf.subarray(start, end).lastIndexOf(Buffer.from([0xff, 0xd9])) + 2),
    );
    at = end;
  }
}

/**
 * The page with its black boxes turned white, as PNG. Tesseract reads poorly next to large solid
 * blocks, and what matters is what is readable outside them: a pixel belongs to a box when it is
 * dark and lies in a dark run at least 24 px wide and 24 px tall, which no glyph stroke is.
 * (sharp comes with @huggingface/transformers; it is only used here to decode the JPEG.)
 */
async function withoutBoxes(jpeg: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const dark = (i: number) => (data[i] ?? 255) < 60;
  const horizontal = new Uint16Array(width * height);
  for (let y = 0; y < height; y++) {
    let run = 0;
    for (let x = 0; x < width; x++) {
      run = dark(y * width + x) ? run + 1 : 0;
      horizontal[y * width + x] = run;
    }
    for (let x = width - 2; x >= 0; x--) {
      const i = y * width + x;
      const here = horizontal[i] ?? 0;
      const next = horizontal[i + 1] ?? 0;
      if (here > 0 && next > here) horizontal[i] = next;
    }
  }
  const out = Buffer.from(data);
  for (let x = 0; x < width; x++) {
    let y = 0;
    while (y < height) {
      if (!dark(y * width + x)) {
        y++;
        continue;
      }
      let end = y;
      while (end < height && dark(end * width + x)) end++;
      if (end - y >= 24) {
        for (let k = y; k < end; k++)
          if ((horizontal[k * width + x] ?? 0) >= 24) out[k * width + x] = 255;
      }
      y = end;
    }
  }
  return sharp(out, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
}

let ocr: Worker | undefined;
async function read(img: Buffer): Promise<string> {
  if (!ocr) throw new Error("OCR not started");
  const { data } = await ocr.recognize(await withoutBoxes(img));
  return data.text.toLowerCase().replace(/\s+/g, " ");
}

describe.skipIf(!run)("desktop app on PDFs", () => {
  beforeAll(async () => {
    expect(existsSync(BIN), `${BIN} (build it with make desktop)`).toBe(true);
    const value = (await wd("POST", "/session", {
      capabilities: { alwaysMatch: { "tauri:options": { application: BIN } } },
    })) as { sessionId: string };
    session = value.sessionId;
    ocr = await createWorker("eng", 1, {
      langPath: join(ROOT, "public/ocr/lang"),
      gzip: false,
      cacheMethod: "none",
    });
  });

  afterAll(async () => {
    await ocr?.terminate();
    if (session) await wd("DELETE", s("")).catch(() => undefined);
  });

  it("control: the OCR check reads these values when nothing covers them", async () => {
    const lines = (CLINIC[0] ?? [])
      .map(
        (l, i) =>
          `<text x="72" y="${String(120 + i * 48)}" font-family="sans-serif" font-size="24">${l}</text>`,
      )
      .join("");
    const page = await sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="1224" height="600"><rect width="100%" height="100%" fill="white"/>${lines}</svg>`,
      ),
    )
      .jpeg()
      .toBuffer();
    const seen = await read(page);
    for (const word of [...HIDDEN, "paciente"])
      expect(seen, `control should read "${word}"`).toContain(word);
  });

  it("finds more with extended detection, and the exported PDF hides every value", async () => {
    const path = join(dir, "clinic.pdf");
    writeFileSync(path, buildTextPdf(CLINIC));

    // Without the extended model first, for comparison (DistilBERT stays as the user left it).
    await setExtended(false);
    await open(path, "clinic.pdf");
    const without = await boxTypes();

    await setExtended(true);
    await open(path, "clinic.pdf");
    const withExt = await boxTypes();
    console.log("boxes without extended:", without.join(", "));
    console.log("boxes with extended:   ", withExt.join(", "));
    expect(withExt).toEqual(expect.arrayContaining(["PERSON", "ADDRESS", "EMAIL", "IBAN"]));
    // The rules find the rest by themselves; the name in lowercase needs a model. The small one may be
    // stored in this profile by an earlier run, and then it can find it too.
    const small = (await exec('return caches.has("pii-lens-model-v1")')) === true;
    if (!small) expect(without).not.toContain("PERSON");

    const pdf = await redactAndSave("clinic.redacted.pdf");
    const raw = pdf.toString("latin1");
    expect(raw.startsWith("%PDF-")).toBe(true);
    expect(raw).not.toMatch(/maria|sanchez|Mayor|ES91|Jane Doe|Secret Title|Helvetica/);
    const pages = jpegs(pdf);
    expect(pages).toHaveLength(2);

    const seen = (await Promise.all(pages.map(read))).join(" | ");
    console.log("OCR of the redacted file:", seen);
    for (const word of KEPT) expect(seen, `"${word}" should stay readable`).toContain(word);
    for (const word of HIDDEN) expect(seen, `"${word}" must not be readable`).not.toContain(word);
  });

  it("counts the candidates, and leaves a value visible when the reviewer says so", async () => {
    const path = join(dir, "review.pdf");
    writeFileSync(path, buildTextPdf(CLINIC));
    await setExtended(true);
    await open(path, "review.pdf");
    const figure = async (name: string) => Number(await text(`metric-${name}`));
    const terms = await figure("terms");
    expect(terms).toBeGreaterThanOrEqual(4);
    expect(await figure("pending")).toBe(terms);

    // "Show" selects the box of the value on the page.
    await click(await button(/^show$/));
    await until("a selected box", async () =>
      exec(
        `return document.querySelector('[data-testid="pdf-box"][data-selected="true"]') !== null`,
      ),
    );
    const leave = (await until("the button for the email", async () =>
      wd("POST", s("/element"), {
        using: "css selector",
        value: 'button[aria-label="Leave maria.example@example.org visible"]',
      }),
    )) as El;
    await click(leave);
    await until("the decision to count", async () => (await figure("visible")) === 1);
    expect(await figure("pending")).toBe(terms - 1);
    if (process.env.PII_LENS_SCREENSHOT) {
      const png = (await wd("GET", s("/screenshot"))) as string;
      writeFileSync(process.env.PII_LENS_SCREENSHOT, Buffer.from(png, "base64"));
    }

    const [page] = jpegs(await redactAndSave("review.redacted.pdf"));
    if (!page) throw new Error("no rebuilt page");
    const seen = await read(page);
    expect(seen).toContain("example.org");
    for (const word of ["sanchez", "28013", "es91"])
      expect(seen, `"${word}" must not be readable`).not.toContain(word);
  });

  it("reads a scan with a digital stamp by OCR and covers what is in the picture", async () => {
    const fx = SCAN_FIXTURES.find((f) => f.name === "scan-stamped");
    if (!fx) throw new Error("fixture missing");
    const rows = fx.lines.map((l, i) => {
      const line = l.map((x) => (typeof x === "string" ? x : x.secret)).join("");
      return `<text x="110" y="${String(180 + i * 70)}" font-family="sans-serif" font-size="30">${line}</text>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1224" height="1584"><rect width="100%" height="100%" fill="white"/>${rows.join("")}</svg>`;
    const path = join(dir, "stamped.pdf");
    writeFileSync(
      path,
      scanPdf(fx, await sharp(Buffer.from(svg)).jpeg({ quality: 95 }).toBuffer()),
    );
    await setExtended(true);
    await open(path, "stamped.pdf");
    expect(await text("document-panel")).toContain("read with OCR");
    expect(await boxTypes()).toEqual(expect.arrayContaining(["EMAIL", "IBAN", "ID_NUMBER"]));

    const [page] = jpegs(await redactAndSave("stamped.redacted.pdf"));
    if (!page) throw new Error("no rebuilt page");
    const seen = await read(page);
    for (const word of ["invoice", "friday"]) expect(seen).toContain(word);
    for (const word of ["maria", "es91", "1332", "345 678", "12345678z"])
      expect(seen, `"${word}" must not be readable`).not.toContain(word);
  });

  it("redacts a Word document and leaves none of its values in the file", async () => {
    const path = join(dir, "letter.docx");
    writeFileSync(path, buildDocx());
    await setExtended(true);
    await open(path, "letter.docx");
    const files = unzipSync(new Uint8Array(await redactAndSave("letter.redacted.docx")));
    const all = Object.values(files)
      .map((b) => strFromU8(b))
      .join("\n");
    for (const secret of Object.values(FIXTURE_SECRETS)) expect(all).not.toContain(secret);
  });

  it("redacts a batch from files and a ZIP into one ZIP, with nothing original in its records", async () => {
    const secrets = [
      "maria.example@example.org",
      "12345678Z",
      "ES91 2100 0418 4502 0005 1332",
      "Talleres Meseta, S.L.",
      "Ayuntamiento de Lugo",
    ];
    const [mail = "", dni = "", iban = "", company = "", council = ""] = secrets;
    const note = join(dir, "nota 12345678Z.txt");
    writeFileSync(note, `Escriba a ${mail}. DNI ${dni}. Firma ${company} ante el ${council}.`);
    const letter = join(dir, "carta.docx");
    writeFileSync(letter, buildDocx());
    const bundle = join(dir, "expedientes.zip");
    writeFileSync(
      bundle,
      zipSync({ "2024/aviso.txt": strToU8(`Cuenta ${iban}.`), "2024/datos.xlsx": strToU8("x") }),
    );
    await reload();
    await setExtended(true);
    await exec(`document.querySelector('[data-testid="batch-panel"]').open = true`);
    const input = (await wd("POST", s("/element"), {
      using: "css selector",
      value: 'input[aria-label="Add files to the batch"]',
    })) as El;
    await wd("POST", s(`/element/${id(input)}/value`), { text: [note, letter, bundle].join("\n") });
    await until(
      "three documents analysed",
      async () =>
        ((await text("batch-totals")) ?? "").startsWith("3 documents") &&
        (await exec(
          `return [...document.querySelectorAll('[data-testid="batch-item"]')].every((i) => /candidates, /.test(i.textContent))`,
        )),
    );
    expect(await text("batch-skipped")).toContain("datos.xlsx");
    // Nothing goes out before somebody reviews it or accepts it.
    expect(
      await exec(
        `return [...document.querySelectorAll("button")].find((b) => /into a ZIP/.test(b.textContent)).disabled`,
      ),
    ).toBe(true);
    await click(await button(/^accept the 3 left/));
    await click(await button(/into a ZIP/));
    const zip = unzipSync(new Uint8Array(await saveAs("lote.zip")));
    const names = Object.keys(zip).sort();
    expect(names).toEqual([
      "audit/aviso.redacted.txt.json",
      "audit/carta.redacted.docx.json",
      "audit/document-001.redacted.txt.json",
      "certificate.html",
      "documents/aviso.redacted.txt",
      "documents/carta.redacted.docx",
      "documents/document-001.redacted.txt",
    ]);
    const docx = unzipSync(zip["documents/carta.redacted.docx"] ?? new Uint8Array());
    const all = [...Object.entries(zip), ...Object.entries(docx)]
      .filter(([name]) => !name.endsWith(".docx"))
      .map(([, bytes]) => strFromU8(bytes))
      .join("\n");
    for (const secret of [...secrets, ...Object.values(FIXTURE_SECRETS)])
      expect(all).not.toContain(secret);
  });

  it.runIf(process.env.PII_LENS_E2E_MODEL === "live")(
    "runs the optional browser model inside the window",
    async () => {
      await setExtended(false);
      // Reload to close the document of the test before, and let the panel find out what is stored.
      await reload();
      await new Promise((r) => setTimeout(r, 3_000));
      // A model kept from an earlier run turns itself on, and then there is no button to press.
      const isOn = async () => /Turn off/i.test((await text("model-panel")) ?? "");
      const isLoading = async () => !/turn on/i.test((await text("model-panel")) ?? "");
      if (!(await isOn()) && !(await isLoading())) await click(await button(/turn on/));
      await until("the model to load", isOn, 400_000);
      // open() reloads the page, so the text goes in directly: the model stays loaded.
      const area = (await wd("POST", s("/element"), {
        using: "css selector",
        value: "textarea",
      })) as El;
      await wd("POST", s(`/element/${id(area)}/value`), {
        text: "Me llamo Carmen Ortega y trabajo en Madrid.",
      });
      await until("a name found without the extended model", async () =>
        (await findingTypes()).includes("PERSON"),
      );
      // WebKit's WebAssembly compiler used to eat all the memory about 100 s after loading the model
      // (main.rs, tame_webassembly_compiler), so give it the time to do so.
      const megabytes = () =>
        Math.max(
          ...execFileSync("ps", ["-eo", "rss,comm"], { encoding: "utf8" })
            .split("\n")
            .filter((l) => l.includes("WebKitWeb"))
            .map((l) => parseInt(l, 10) / 1024),
        );
      await new Promise((r) => setTimeout(r, 130_000));
      expect(megabytes()).toBeLessThan(2_000);
      await click(await button(/turn off/));
    },
    600_000,
  );

  it("keeps a page without findings as an unchanged copy, without leaking the others", async () => {
    const path = join(dir, "report.pdf");
    writeFileSync(path, buildTextPdf(CLINIC));
    await setExtended(true);
    await open(path, "report.pdf");
    const keep = (await until("keep pages checkbox", async () =>
      exec(
        `return [...document.querySelectorAll("label")].find((l) => /keep pages without findings unchanged/i.test(l.textContent))?.querySelector("input") ?? null`,
      ),
    )) as El;
    await click(keep);
    const pdf = await redactAndSave("report.redacted.pdf");
    const raw = pdf.toString("latin1");
    expect(raw).toContain("Nothing personal on this second page");
    expect(raw).not.toMatch(/maria|sanchez|Mayor|ES91|Jane Doe|Secret Title/);
    const pages = jpegs(pdf);
    expect(pages).toHaveLength(1);
    const [only] = pages;
    if (!only) throw new Error("no rebuilt page");
    const seen = await read(only);
    for (const word of HIDDEN) expect(seen, `"${word}" must not be readable`).not.toContain(word);
  });
});
