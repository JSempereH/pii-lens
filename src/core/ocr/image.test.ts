import { describe, expect, it } from "vitest";
import { loadImageDocument, type ImageDeps, type Raster } from "./image";
import type { OcrEngine, OcrPage, OcrWord } from "./types";

const word = (text: string, x: number, line: number): OcrWord => ({
  text,
  box: [x, 100 + line * 50, x + 12 * text.length, 130 + line * 50],
  confidence: 95,
  line,
});

const PAGE: OcrPage = {
  width: 800,
  height: 600,
  words: [word("Mail", 0, 0), word("maria@example.org", 60, 0), word("today", 300, 0)],
};

class FakeRaster implements Raster {
  readonly width = 800;
  readonly height = 600;
  readonly source: Blob;
  readonly blacked: (readonly number[])[] = [];
  constructor(source: Blob) {
    this.source = source;
  }
  blackOut(boxes: readonly (readonly number[])[]): void {
    this.blacked.push(...boxes);
  }
  toPng() {
    return Promise.resolve(new Uint8Array([1, 2, 3]));
  }
  toJpeg() {
    return Promise.resolve(new Uint8Array([4, 5]));
  }
}

function setup(reread: OcrPage = { ...PAGE, words: [word("Mail", 0, 0), word("today", 300, 0)] }) {
  const rasters: FakeRaster[] = [];
  let calls = 0;
  const engine: OcrEngine = {
    recognize: () => Promise.resolve(++calls === 1 ? PAGE : reread),
    terminate: () => Promise.resolve(),
  };
  const deps: ImageDeps = {
    decode: (file) => {
      const r = new FakeRaster(file);
      rasters.push(r);
      return Promise.resolve(r);
    },
    engine,
    languages: ["eng"],
  };
  return { deps, rasters };
}

describe("loadImageDocument", () => {
  const file = new Blob(["x"], { type: "image/png" });

  it("reads the image with OCR and exposes its text, flagged as OCR", async () => {
    const { deps } = setup();
    const doc = await loadImageDocument("scan.png", file, deps);
    expect(doc.kind).toBe("image");
    expect(doc.ocr).toBe(true);
    expect(doc.text).toBe("Mail maria@example.org today");
    expect(doc.notices.join(" ")).toMatch(/OCR/);
  });

  it("blacks out the words of the masked range, on a fresh copy, and checks the output", async () => {
    const { deps, rasters } = setup();
    const doc = await loadImageDocument("scan.png", file, deps);
    const start = doc.text.indexOf("maria");
    const result = await doc.redact(
      [{ start, end: start + "maria@example.org".length, output: "[EMAIL_1]" }],
      ["maria@example.org"],
    );
    const target = rasters[1];
    expect(target?.blacked).toHaveLength(1);
    expect(rasters[0]?.blacked).toHaveLength(0);
    expect(result.mime).toBe("image/png");
    expect(result.filename).toBe("scan.redacted.png");
    expect(result.verification.ok).toBe(true);
    expect(result.previews).toHaveLength(1);
  });

  it("fails the check, and says so, when a masked value can still be read in the output", async () => {
    const { deps } = setup(PAGE);
    const doc = await loadImageDocument("scan.png", file, deps);
    const result = await doc.redact([{ start: 5, end: 22, output: "x" }], ["maria@example.org"]);
    expect(result.verification.ok).toBe(false);
    expect(result.verification.message).toMatch(/can still be read/);
  });

  it("rejects a file that is not an image and one that is too large", async () => {
    const { deps } = setup();
    await expect(
      loadImageDocument("x.png", file, { ...deps, decode: () => Promise.reject(new Error("bad")) }),
    ).rejects.toThrow(/could not be read as an image/);
    const big = { size: 31 * 1024 * 1024 } as Blob;
    await expect(loadImageDocument("x.png", big, deps)).rejects.toThrow(/30 MB/);
  });

  it("says when there is no text", async () => {
    const { deps } = setup();
    const empty: ImageDeps = {
      ...deps,
      engine: {
        recognize: () => Promise.resolve({ ...PAGE, words: [] }),
        terminate: () => Promise.resolve(),
      },
    };
    const doc = await loadImageDocument("blank.png", file, empty);
    expect(doc.text).toBe("");
    expect(doc.notices[0]).toMatch(/No text was found/);
  });
});
