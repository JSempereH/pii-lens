import { zlibSync } from "fflate";
/**
 * Builds a tiny synthetic text PDF (Helvetica, one page per entry) for tests.
 * The content streams are plain text, so no PDF library is needed to make it.
 */
const esc = (s: string): string => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function buildTextPdf(pages: readonly (readonly string[])[]): Uint8Array<ArrayBuffer> {
  const objs: string[] = [];
  const kids: string[] = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((lines, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    kids.push(`${String(pageId)} 0 R`);
    const body = lines
      .map((l, row) => `BT /F1 12 Tf 72 ${String(720 - row * 24)} Td (${esc(l)}) Tj ET`)
      .join("\n");
    objs[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(contentId)} 0 R >>`;
    objs[contentId] = `<< /Length ${String(body.length)} >>\nstream\n${body}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${String(pages.length)} >>`;
  objs[objs.length] = "<< /Title (Secret Title) /Author (Jane Doe) >>";
  const infoId = objs.length - 1;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = out.length;
    out += `${String(id)} 0 obj\n${objs[id] ?? ""}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${String(objs.length)}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id++)
    out += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${String(objs.length)} /Root 1 0 R /Info ${String(infoId)} 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return new Uint8Array(new TextEncoder().encode(out));
}

/**
 * The same kind of page as buildTextPdf, but written the way current PDF producers do it:
 * most objects packed in a compressed object stream, and a compressed cross-reference stream
 * with a PNG "Up" predictor. Used to test that the page copier reads both layouts.
 */
export function buildCompressedPdf(pages: readonly (readonly string[])[]): Uint8Array<ArrayBuffer> {
  const e = new TextEncoder();
  const packed: { id: number; text: string }[] = [];
  const plain: { id: number; bytes: Uint8Array }[] = [];
  const kids: string[] = [];
  packed.push({ id: 1, text: "<< /Type /Catalog /Pages 2 0 R >>" });
  packed.push({ id: 3, text: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>" });
  pages.forEach((lines, i) => {
    const pageId = 4 + i * 2;
    kids.push(`${String(pageId)} 0 R`);
    packed.push({
      id: pageId,
      text: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${String(pageId + 1)} 0 R >>`,
    });
    const body = lines
      .map((l, row) => `BT /F1 12 Tf 72 ${String(720 - row * 24)} Td (${esc(l)}) Tj ET`)
      .join("\n");
    const z = zlibSync(e.encode(body));
    plain.push({
      id: pageId + 1,
      bytes: concat([
        e.encode(`<< /Length ${String(z.length)} /Filter /FlateDecode >>\nstream\n`),
        z,
        e.encode("\nendstream"),
      ]),
    });
  });
  packed.push({
    id: 2,
    text: `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${String(pages.length)} >>`,
  });
  packed.sort((a, b) => a.id - b.id);

  let header = "";
  let body = "";
  for (const o of packed) {
    header += `${String(o.id)} ${String(body.length)} `;
    body += o.text + "\n";
  }
  const objStm = zlibSync(e.encode(header + body));
  const stmId = 4 + pages.length * 2;
  const xrefId = stmId + 1;

  const parts: Uint8Array[] = [e.encode("%PDF-1.5\n%âãÏÓ\n".replace(/[\u0080-ÿ]/g, "?"))];
  let at = parts[0]?.length ?? 0;
  const offsets = new Map<number, number>();
  const add = (id: number, bytes: Uint8Array): void => {
    offsets.set(id, at);
    const chunk = concat([e.encode(`${String(id)} 0 obj\n`), bytes, e.encode("\nendobj\n")]);
    parts.push(chunk);
    at += chunk.length;
  };
  for (const p of plain) add(p.id, p.bytes);
  add(
    stmId,
    concat([
      e.encode(
        `<< /Type /ObjStm /N ${String(packed.length)} /First ${String(header.length)} /Length ${String(objStm.length)} /Filter /FlateDecode >>\nstream\n`,
      ),
      objStm,
      e.encode("\nendstream"),
    ]),
  );

  // Cross-reference rows, [type, field2, field3] with widths [1, 3, 1].
  const size = xrefId + 1;
  const rows: number[][] = [[0, 0, 255]];
  for (let id = 1; id < xrefId; id++) {
    const index = packed.findIndex((o) => o.id === id);
    if (index >= 0) rows.push([2, stmId, index]);
    else rows.push([1, offsets.get(id) ?? 0, 0]);
  }
  const xrefAt = at;
  rows.push([1, xrefAt, 0]);
  const raw: number[][] = rows.map((r) => [
    r[0] ?? 0,
    (r[1] ?? 0) >> 16,
    ((r[1] ?? 0) >> 8) & 255,
    (r[1] ?? 0) & 255,
    r[2] ?? 0,
  ]);
  // PNG "Up" predictor: each row is stored as the difference from the row above.
  const predicted = new Uint8Array(raw.length * 6);
  raw.forEach((row, i) => {
    predicted[i * 6] = 2;
    row.forEach((v, k) => {
      predicted[i * 6 + 1 + k] = (v - (raw[i - 1]?.[k] ?? 0) + 256) & 255;
    });
  });
  const xz = zlibSync(predicted);
  parts.push(
    concat([
      e.encode(
        `${String(xrefId)} 0 obj\n<< /Type /XRef /Size ${String(size)} /W [1 3 1] /Root 1 0 R /Length ${String(xz.length)} /Filter /FlateDecode /DecodeParms << /Predictor 12 /Columns 5 >> >>\nstream\n`,
      ),
      xz,
      e.encode(`\nendstream\nendobj\nstartxref\n${String(xrefAt)}\n%%EOF\n`),
    ]),
  );
  return concat(parts) as Uint8Array<ArrayBuffer>;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
