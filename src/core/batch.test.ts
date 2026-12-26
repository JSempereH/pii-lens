import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { buildZip, expandFiles, MAX_BATCH_FILES, redactOpened, safeFilename } from "./batch";
import { DEFAULT_MASK_CONFIG } from "./mask/config";
import { applyMask } from "./mask/operators";
import { analyseText, rulesForDocument } from "./pipeline";

const zip = (files: Record<string, string>, name = "in.zip") =>
  new File(
    [
      new Uint8Array(
        zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)]))),
      ),
    ],
    name,
  );

describe("batch input", () => {
  it("opens ZIP files, keeps the base name and lists what it cannot read", async () => {
    const { files, skipped } = await expandFiles([
      new File(["a"], "a.txt"),
      new File(["x"], "sheet.xlsx"),
      zip({ "../../etc/b.txt": "b", "dir/c.md": "c", "dir/run.exe": "x", "__MACOSX/._b.txt": "x" }),
    ]);
    expect(files.map((f) => f.name)).toEqual(["a.txt", "b.txt", "c.md"]);
    expect(await files[1]?.text()).toBe("b");
    expect(skipped).toEqual(["sheet.xlsx", "dir/run.exe", "__MACOSX/._b.txt"]);
  });

  it("refuses a broken ZIP, too many files, and a small ZIP that unpacks to too much", async () => {
    await expect(expandFiles([new File(["nope"], "x.zip")])).rejects.toThrow(/cannot be read/);
    const many = Array.from({ length: MAX_BATCH_FILES + 1 }, (_, i) => new File(["a"], `${i}.txt`));
    await expect(expandFiles(many)).rejects.toThrow(/Too many files/);
    const bomb = zip({ "a.txt": "a" });
    const bytes = new Uint8Array(await bomb.arrayBuffer());
    // The declared size, in the central directory, says 1 GB.
    const at = bytes.findIndex(
      (_, i) => bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 1,
    );
    new DataView(bytes.buffer).setUint32(at + 24, 1_000_000_000, true);
    await expect(expandFiles([new File([bytes], "b.zip")])).rejects.toThrow(/too large/);
  });
});

describe("batch output", () => {
  it("redacts a text file and refuses one where a masked value is still readable", async () => {
    const text = "Correo maria@example.org, DNI 12345678Z.";
    const spans = await analyseText(text, rulesForDocument(undefined, false), []);
    const opened = { kind: "text", name: "carta.txt", text } as const;
    const good = await redactOpened(
      opened,
      applyMask(text, spans, DEFAULT_MASK_CONFIG).segments,
      false,
    );
    expect(good.verification.ok).toBe(true);
    expect(good.filename).toBe("carta.redacted.txt");
    expect(strFromU8(good.bytes)).toBe("Correo [EMAIL_1], DNI [ID_NUMBER_1].");
    const bad = await redactOpened(
      opened,
      [
        { kind: "masked", original: "Lugo", output: "[X]", type: "ADDRESS" },
        { kind: "text", original: " y Lugo", output: " y Lugo" },
      ],
      false,
    );
    expect(bad.verification.ok).toBe(false);
  });

  it("a detector that fails makes the analysis fail", async () => {
    const broken = {
      id: "x",
      kind: "model",
      version: "1",
      detect: () => Promise.reject(new Error("out of memory")),
    } as const;
    await expect(
      analyseText("a", [...rulesForDocument(undefined, false), broken], []),
    ).rejects.toThrow("out of memory");
  });

  it("replaces file names that carry personal data, and never repeats one", () => {
    const taken = new Set<string>();
    const name = (n: string, i: number) => safeFilename(n, ["María Sánchez López"], i, taken);
    expect(name("nomina_maria-SANCHEZ.redacted.pdf", 1)).toBe("document-001.redacted.pdf");
    expect(name("12345678Z.redacted.pdf", 2)).toBe("document-002.redacted.pdf");
    expect(name("acta 2024.redacted.docx", 3)).toBe("acta 2024.redacted.docx");
    expect(name("Acta 2024.redacted.docx", 4)).toBe("Acta 2024-2.redacted.docx");
  });

  it("builds a ZIP that opens again", () => {
    const out = unzipSync(buildZip([{ name: "documents/a.txt", bytes: strToU8("hola") }]));
    expect(strFromU8(out["documents/a.txt"] ?? new Uint8Array())).toBe("hola");
  });
});
