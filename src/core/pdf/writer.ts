import { objectBytes, serialize, type CopiedPages } from "./copy";

/**
 * Minimal PDF writer: one JPEG per page, no text, no metadata beyond the producer. Writing our
 * own avoids a PDF library, and an image-only file is exactly what real redaction by rasterizing
 * needs. A page can also be a copy of an original page (see copy.ts), for the optional export
 * that keeps pages without findings as they were.
 */
export interface ImagePage {
  /** Page size in points. */
  readonly width: number;
  readonly height: number;
  readonly jpeg: Uint8Array;
  /** Pixel size of the JPEG. */
  readonly pixelWidth: number;
  readonly pixelHeight: number;
}

/** A page taken from the original file: an index into the `copied` pages given to writePdf. */
export interface KeptPage {
  readonly kept: number;
}

const enc = new TextEncoder();
const num = (n: number): string => (Math.round(n * 100) / 100).toString();

export function writeImagePdf(pages: readonly ImagePage[]): Uint8Array<ArrayBuffer> {
  return writePdf(pages);
}

export function writePdf(
  pages: readonly (ImagePage | KeptPage)[],
  copied?: CopiedPages,
): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (data: Uint8Array | string): void => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    chunks.push(bytes);
    length += bytes.length;
  };
  const begin = (id: number): void => {
    offsets[id] = length;
    push(`${String(id)} 0 obj\n`);
  };

  // Object ids: 1 catalog, 2 page tree, then each page's objects in order, then the info.
  const first: number[] = [];
  let next = 3;
  for (const p of pages) {
    first.push(next);
    next += "kept" in p ? 1 : 3;
  }
  // Shared objects of the copied pages come after all pages; their references shift by `shared`.
  const shared = next - 1;
  const total = next + (copied?.objects.length ?? 0);

  push("%PDF-1.4\n%âãÏÓ\n".replace(/[\u0080-ÿ]/g, "?"));
  const kids = first.map((id) => `${String(id)} 0 R`).join(" ");

  begin(1);
  push("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  begin(2);
  push(`<< /Type /Pages /Kids [${kids}] /Count ${String(pages.length)} >>\nendobj\n`);

  pages.forEach((p, i) => {
    const pageId = first[i] ?? 3;
    if ("kept" in p) {
      const page = copied?.pages[p.kept];
      if (!page) throw new Error("Missing copied page.");
      const dict = serialize(page, shared).replace(/^<</, "<</Parent 2 0 R ");
      offsets[pageId] = length;
      push(`${String(pageId)} 0 obj\n${dict}\nendobj\n`);
      return;
    }
    const contentId = pageId + 1;
    const imageId = pageId + 2;
    begin(pageId);
    push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.width)} ${num(p.height)}] ` +
        `/Resources << /XObject << /Im0 ${String(imageId)} 0 R >> >> /Contents ${String(contentId)} 0 R >>\nendobj\n`,
    );
    const content = `q ${num(p.width)} 0 0 ${num(p.height)} 0 0 cm /Im0 Do Q`;
    begin(contentId);
    push(`<< /Length ${String(content.length)} >>\nstream\n${content}\nendstream\nendobj\n`);
    begin(imageId);
    push(
      `<< /Type /XObject /Subtype /Image /Width ${String(p.pixelWidth)} /Height ${String(p.pixelHeight)} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${String(p.jpeg.length)} >>\nstream\n`,
    );
    push(p.jpeg);
    push("\nendstream\nendobj\n");
  });

  copied?.objects.forEach((o, k) => {
    offsets[shared + 1 + k] = length;
    push(objectBytes(o, shared + 1 + k, shared));
  });

  const infoId = total;
  begin(infoId);
  push("<< /Producer (PII Lens) >>\nendobj\n");

  const xref = length;
  push(`xref\n0 ${String(total + 1)}\n0000000000 65535 f \n`);
  for (let id = 1; id <= total; id++) {
    push(`${String(offsets[id] ?? 0).padStart(10, "0")} 00000 n \n`);
  }
  push(
    `trailer\n<< /Size ${String(total + 1)} /Root 1 0 R /Info ${String(infoId)} 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`,
  );

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
