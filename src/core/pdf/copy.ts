import { unzlibSync } from "fflate";

/**
 * A small, strict PDF reader that can copy whole pages out of a file, unchanged, for the
 * optional "keep pages without findings" export. It reads classic and stream cross references
 * and object streams, copies the objects a page needs and nothing else (no metadata, no
 * annotations, no document-level data), and refuses anything it cannot copy faithfully. A page
 * that cannot be copied is rasterized like any other, so a refusal never weakens the export.
 *
 * Not supported on purpose: encryption, filters other than Flate on structural streams, and
 * pages whose resources point back into the page tree.
 */
export class PdfCopyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PdfCopyError";
  }
}

class Name {
  constructor(readonly n: string) {}
}
class Str {
  constructor(readonly b: Uint8Array) {}
}
class Ref {
  constructor(readonly num: number) {}
}
type Dict = Map<string, Value>;
class Stream {
  constructor(
    readonly dict: Dict,
    readonly raw: Uint8Array,
  ) {}
}
type Value = null | boolean | number | Name | Str | Ref | Value[] | Dict | Stream;

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set("()<>[]{}/%".split("").map((c) => c.charCodeAt(0)));
const isRegular = (c: number): boolean => !WS.has(c) && !DELIM.has(c);
const MAX_OBJECTS = 4000;
const MAX_DEPTH = 64;

class Parser {
  pos: number;
  constructor(
    readonly b: Uint8Array,
    start = 0,
    readonly resolveLength?: (v: Value) => number,
  ) {
    this.pos = start;
  }

  skip(): void {
    for (;;) {
      const c = this.b[this.pos];
      if (c === undefined) return;
      if (WS.has(c)) this.pos++;
      else if (c === 37)
        while (this.pos < this.b.length && ![10, 13].includes(this.b[this.pos] ?? 0)) this.pos++;
      else return;
    }
  }

  word(): string {
    const s = this.pos;
    while (this.pos < this.b.length && isRegular(this.b[this.pos] ?? 0)) this.pos++;
    return String.fromCharCode(...this.b.subarray(s, this.pos));
  }

  value(depth = 0): Value {
    if (depth > MAX_DEPTH) throw new PdfCopyError("PDF nesting is too deep.");
    this.skip();
    const c = this.b[this.pos];
    if (c === undefined) throw new PdfCopyError("Unexpected end of PDF.");
    if (c === 60 && this.b[this.pos + 1] === 60) return this.dict(depth);
    if (c === 60) return this.hex();
    if (c === 40) return this.literal();
    if (c === 91) {
      this.pos++;
      const arr: Value[] = [];
      for (;;) {
        this.skip();
        if (this.b[this.pos] === 93) {
          this.pos++;
          return arr;
        }
        if (this.pos >= this.b.length) throw new PdfCopyError("Unterminated array.");
        arr.push(this.value(depth + 1));
      }
    }
    if (c === 47) return this.name();
    const w = this.word();
    if (w === "") throw new PdfCopyError("Unexpected character in PDF.");
    if (w === "true") return true;
    if (w === "false") return false;
    if (w === "null") return null;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const n = Number(w);
      if (/^\d+$/.test(w)) {
        // "12 0 R" is a reference; a lone integer is a number.
        const save = this.pos;
        this.skip();
        const g = this.word();
        if (/^\d+$/.test(g)) {
          this.skip();
          if (this.b[this.pos] === 82 && !isRegular(this.b[this.pos + 1] ?? 32)) {
            this.pos++;
            return new Ref(n);
          }
        }
        this.pos = save;
      }
      return n;
    }
    throw new PdfCopyError(`Unsupported token "${w.slice(0, 20)}".`);
  }

  name(): Name {
    this.pos++;
    let out = "";
    while (this.pos < this.b.length && isRegular(this.b[this.pos] ?? 0)) {
      const c = this.b[this.pos] ?? 0;
      if (c === 35) {
        const hex = String.fromCharCode(this.b[this.pos + 1] ?? 0, this.b[this.pos + 2] ?? 0);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          this.pos += 3;
          continue;
        }
      }
      out += String.fromCharCode(c);
      this.pos++;
    }
    return new Name(out);
  }

  hex(): Str {
    this.pos++;
    let h = "";
    while (this.pos < this.b.length && this.b[this.pos] !== 62) {
      const ch = String.fromCharCode(this.b[this.pos] ?? 0);
      if (/[0-9a-fA-F]/.test(ch)) h += ch;
      this.pos++;
    }
    this.pos++;
    if (h.length % 2) h += "0";
    return new Str(Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16)));
  }

  literal(): Str {
    this.pos++;
    const out: number[] = [];
    let depth = 1;
    while (this.pos < this.b.length) {
      const c = this.b[this.pos++] ?? 0;
      if (c === 92) {
        const e = this.b[this.pos++] ?? 0;
        const map: Record<number, number> = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 };
        if (e in map) out.push(map[e] ?? 0);
        else if (e >= 48 && e <= 55) {
          let v = e - 48;
          for (
            let i = 0;
            i < 2 && (this.b[this.pos] ?? 0) >= 48 && (this.b[this.pos] ?? 0) <= 55;
            i++
          )
            v = v * 8 + ((this.b[this.pos++] ?? 48) - 48);
          out.push(v & 255);
        } else if (e === 13) {
          if (this.b[this.pos] === 10) this.pos++;
        } else if (e !== 10) out.push(e);
      } else if (c === 40) {
        depth++;
        out.push(c);
      } else if (c === 41) {
        if (--depth === 0) return new Str(Uint8Array.from(out));
        out.push(c);
      } else out.push(c);
    }
    throw new PdfCopyError("Unterminated string.");
  }

  dict(depth: number): Dict {
    this.pos += 2;
    const d: Dict = new Map();
    for (;;) {
      this.skip();
      if (this.b[this.pos] === 62 && this.b[this.pos + 1] === 62) {
        this.pos += 2;
        return d;
      }
      if (this.b[this.pos] !== 47) throw new PdfCopyError("Malformed dictionary.");
      const key = this.name().n;
      d.set(key, this.value(depth + 1));
    }
  }

  /** After a dictionary: the stream that follows it, if any. */
  streamAfter(d: Dict): Stream | null {
    this.skip();
    if (String.fromCharCode(...this.b.subarray(this.pos, this.pos + 6)) !== "stream") return null;
    this.pos += 6;
    if (this.b[this.pos] === 13) this.pos++;
    if (this.b[this.pos] === 10) this.pos++;
    const declared = this.resolveLength ? this.resolveLength(d.get("Length") ?? null) : -1;
    let end = this.pos + declared;
    const tail = (e: number): boolean => {
      let p = e;
      while (WS.has(this.b[p] ?? 0)) p++;
      return String.fromCharCode(...this.b.subarray(p, p + 9)) === "endstream";
    };
    if (declared < 0 || end > this.b.length || !tail(end)) {
      // The declared length is wrong: look for the keyword, as readers do.
      const at = indexOf(this.b, "endstream", this.pos);
      if (at < 0) throw new PdfCopyError("Stream has no end.");
      end = at;
      if (this.b[end - 1] === 10) end--;
      if (this.b[end - 1] === 13) end--;
    }
    const raw = this.b.slice(this.pos, end);
    this.pos = end;
    return new Stream(d, raw);
  }
}

function indexOf(b: Uint8Array, s: string, from: number): number {
  const needle = Uint8Array.from(s, (c) => c.charCodeAt(0));
  outer: for (let i = from; i <= b.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const asDict = (v: Value | undefined): Dict | null =>
  v instanceof Map ? v : v instanceof Stream ? v.dict : null;
const asName = (v: Value | undefined): string | null => (v instanceof Name ? v.n : null);
const asNum = (v: Value | undefined): number | null => (typeof v === "number" ? v : null);

type Entry = { kind: "offset"; at: number } | { kind: "packed"; stream: number; index: number };

/** Undoes PNG predictors (10 to 15), the only predictor structural streams use in practice. */
function unpredict(data: Uint8Array, parms: Dict | null): Uint8Array {
  const predictor = asNum(parms?.get("Predictor")) ?? 1;
  if (predictor === 1) return data;
  if (predictor < 10) throw new PdfCopyError("Unsupported predictor.");
  const columns = asNum(parms?.get("Columns")) ?? 1;
  const colors = asNum(parms?.get("Colors")) ?? 1;
  const bits = asNum(parms?.get("BitsPerComponent")) ?? 8;
  const bpp = Math.max(1, Math.ceil((colors * bits) / 8));
  const rowLen = Math.ceil((columns * colors * bits) / 8);
  const rows = Math.floor(data.length / (rowLen + 1));
  const out = new Uint8Array(rows * rowLen);
  for (let r = 0; r < rows; r++) {
    const f = data[r * (rowLen + 1)] ?? 0;
    for (let i = 0; i < rowLen; i++) {
      const x = data[r * (rowLen + 1) + 1 + i] ?? 0;
      const a = i >= bpp ? (out[r * rowLen + i - bpp] ?? 0) : 0;
      const b = r > 0 ? (out[(r - 1) * rowLen + i] ?? 0) : 0;
      const c = r > 0 && i >= bpp ? (out[(r - 1) * rowLen + i - bpp] ?? 0) : 0;
      let v = x;
      if (f === 1) v = x + a;
      else if (f === 2) v = x + b;
      else if (f === 3) v = x + ((a + b) >> 1);
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      out[r * rowLen + i] = v & 255;
    }
  }
  return out;
}

function decodeFlate(s: Stream): Uint8Array {
  const f = s.dict.get("Filter");
  const names = Array.isArray(f) ? f.map(asName) : [asName(f)];
  if (names.length !== 1 || names[0] !== "FlateDecode")
    throw new PdfCopyError("A structural stream uses a filter that is not supported.");
  const p = s.dict.get("DecodeParms");
  const parms = asDict(Array.isArray(p) ? p[0] : p);
  try {
    return unpredict(unzlibSync(s.raw), parms);
  } catch (e) {
    if (e instanceof PdfCopyError) throw e;
    throw new PdfCopyError("A structural stream could not be decompressed.");
  }
}

export interface CopiedPages {
  /** Page dictionaries without /Parent, in the order asked. References point into `objects`. */
  readonly pages: readonly Dict[];
  /** Objects shared by all copied pages (fonts, images) so each is written once. Reference `k` is `objects[k - 1]`. */
  readonly objects: readonly Value[];
}

export class PdfSource {
  private readonly entries = new Map<number, Entry>();
  private readonly cache = new Map<number, Value>();
  private readonly packed = new Map<
    number,
    { nums: number[]; offsets: number[]; first: number; data: Uint8Array }
  >();
  private trailer: Dict = new Map();
  private leaves: Dict[] | null = null;

  constructor(private readonly bytes: Uint8Array) {
    this.readXrefChain();
  }

  get encrypted(): boolean {
    return this.trailer.has("Encrypt");
  }

  get pageCount(): number {
    return this.pages().length;
  }

  private resolveLen = (v: Value): number => {
    const r = v instanceof Ref ? this.get(v.num) : v;
    return typeof r === "number" ? r : -1;
  };

  private readXrefChain(): void {
    const tail = this.bytes.subarray(Math.max(0, this.bytes.length - 2048));
    const at = lastIndexOf(tail, "startxref");
    if (at < 0) throw new PdfCopyError("No cross-reference table.");
    const p = new Parser(tail, at + 9);
    p.skip();
    let next: number | null = Number(p.word());
    const seen = new Set<number>();
    let first = true;
    while (next !== null && Number.isFinite(next) && !seen.has(next)) {
      seen.add(next);
      const trailer = this.readXref(next);
      if (first) {
        this.trailer = trailer;
        first = false;
      }
      next = asNum(trailer.get("Prev"));
    }
    if (first) throw new PdfCopyError("No cross-reference table.");
  }

  private readXref(offset: number): Dict {
    const p = new Parser(this.bytes, offset, this.resolveLen);
    p.skip();
    if (p.word() === "xref") {
      for (;;) {
        p.skip();
        const save = p.pos;
        const w = p.word();
        if (w === "trailer") break;
        const start = Number(w);
        p.skip();
        const count = Number(p.word());
        if (!Number.isFinite(start) || !Number.isFinite(count)) {
          p.pos = save;
          throw new PdfCopyError("Malformed cross-reference table.");
        }
        for (let i = 0; i < count; i++) {
          p.skip();
          const off = Number(p.word());
          p.skip();
          p.word();
          p.skip();
          const kind = p.word();
          if (kind === "n" && !this.entries.has(start + i))
            this.entries.set(start + i, { kind: "offset", at: off });
        }
      }
      const trailer = p.value();
      if (!(trailer instanceof Map)) throw new PdfCopyError("Malformed trailer.");
      const stm = asNum(trailer.get("XRefStm"));
      if (stm !== null) this.readXref(stm);
      return trailer;
    }
    // A cross-reference stream.
    p.pos = offset;
    const obj = this.parseIndirect(p);
    if (!(obj instanceof Stream) || asName(obj.dict.get("Type")) !== "XRef")
      throw new PdfCopyError("Malformed cross-reference stream.");
    const data = decodeFlate(obj);
    const w = (obj.dict.get("W") as Value[] | undefined)?.map((x) => asNum(x) ?? 0) ?? [];
    const size = asNum(obj.dict.get("Size")) ?? 0;
    const index = (obj.dict.get("Index") as Value[] | undefined)?.map((x) => asNum(x) ?? 0) ?? [
      0,
      size,
    ];
    if (w.length !== 3) throw new PdfCopyError("Malformed cross-reference stream.");
    const rowLen = w.reduce((a, b) => a + b, 0);
    const field = (row: number, k: number): number => {
      let at = row * rowLen + w.slice(0, k).reduce((a, b) => a + b, 0);
      let v = 0;
      for (let i = 0; i < (w[k] ?? 0); i++) v = v * 256 + (data[at++] ?? 0);
      return v;
    };
    let row = 0;
    for (let s = 0; s + 1 < index.length; s += 2) {
      for (let i = 0; i < (index[s + 1] ?? 0); i++, row++) {
        const num = (index[s] ?? 0) + i;
        const type = (w[0] ?? 0) === 0 ? 1 : field(row, 0);
        if (this.entries.has(num)) continue;
        if (type === 1) this.entries.set(num, { kind: "offset", at: field(row, 1) });
        else if (type === 2)
          this.entries.set(num, { kind: "packed", stream: field(row, 1), index: field(row, 2) });
      }
    }
    return obj.dict;
  }

  private parseIndirect(p: Parser): Value {
    p.skip();
    p.word();
    p.skip();
    p.word();
    p.skip();
    if (p.word() !== "obj") throw new PdfCopyError("Object not found where the table says.");
    const v = p.value();
    if (v instanceof Map) return p.streamAfter(v) ?? v;
    return v;
  }

  get(num: number): Value {
    if (this.cache.has(num)) return this.cache.get(num) ?? null;
    const e = this.entries.get(num);
    let v: Value = null;
    if (e?.kind === "offset") {
      const p = new Parser(this.bytes, e.at, this.resolveLen);
      v = this.parseIndirect(p);
    } else if (e?.kind === "packed") {
      let s = this.packed.get(e.stream);
      if (!s) {
        const st = this.get(e.stream);
        if (!(st instanceof Stream)) throw new PdfCopyError("Missing object stream.");
        const data = decodeFlate(st);
        const n = asNum(st.dict.get("N")) ?? 0;
        const first = asNum(st.dict.get("First")) ?? 0;
        const hp = new Parser(data, 0);
        const nums: number[] = [];
        const offsets: number[] = [];
        for (let i = 0; i < n; i++) {
          hp.skip();
          nums.push(Number(hp.word()));
          hp.skip();
          offsets.push(Number(hp.word()));
        }
        s = { nums, offsets, first, data };
        this.packed.set(e.stream, s);
      }
      const at = s.first + (s.offsets[e.index] ?? 0);
      if (s.nums[e.index] !== num) throw new PdfCopyError("Object stream index mismatch.");
      v = new Parser(s.data, at).value();
    }
    this.cache.set(num, v);
    return v;
  }

  private deref(v: Value | undefined): Value {
    let cur: Value = v ?? null;
    for (let i = 0; i < 16 && cur instanceof Ref; i++) cur = this.get(cur.num);
    return cur;
  }

  private pages(): Dict[] {
    if (this.leaves) return this.leaves;
    const root = asDict(this.deref(this.trailer.get("Root")));
    const top = asDict(this.deref(root?.get("Pages")));
    if (!top) throw new PdfCopyError("No page tree.");
    const out: Dict[] = [];
    const seen = new Set<Dict>();
    const walk = (node: Dict, inherited: Dict, depth: number): void => {
      if (depth > 32 || seen.has(node)) throw new PdfCopyError("Page tree is malformed.");
      seen.add(node);
      const inh = new Map(inherited);
      for (const k of ["Resources", "MediaBox", "CropBox", "Rotate"]) {
        const v = node.get(k);
        if (v !== undefined) inh.set(k, v);
      }
      const kids = this.deref(node.get("Kids"));
      if (asName(node.get("Type")) === "Pages" || Array.isArray(kids)) {
        for (const kid of Array.isArray(kids) ? kids : []) {
          const d = asDict(this.deref(kid));
          if (d) walk(d, inh, depth + 1);
        }
      } else {
        const leaf = new Map(node);
        for (const [k, v] of inh) if (!leaf.has(k)) leaf.set(k, v);
        out.push(leaf);
      }
    };
    walk(top, new Map(), 0);
    this.leaves = out;
    return out;
  }

  /** The pages copied with everything they need, or a PdfCopyError saying why not. */
  copyPages(indexes: readonly number[]): CopiedPages {
    if (this.encrypted) throw new PdfCopyError("The file is encrypted.");
    const ids = new Map<number, number>();
    const objects: Value[] = [];
    const queue: number[] = [];
    const rewrite = (v: Value, depth: number): Value => {
      if (depth > MAX_DEPTH) throw new PdfCopyError("Nesting is too deep.");
      if (v instanceof Ref) {
        let id = ids.get(v.num);
        if (id === undefined) {
          if (ids.size >= MAX_OBJECTS) throw new PdfCopyError("The pages need too many objects.");
          id = ids.size + 1;
          ids.set(v.num, id);
          objects.push(null);
          queue.push(v.num);
        }
        return new Ref(id);
      }
      if (Array.isArray(v)) return v.map((x) => rewrite(x, depth + 1));
      if (v instanceof Map) return this.rewriteDict(v, rewrite, depth);
      if (v instanceof Stream) return new Stream(this.rewriteDict(v.dict, rewrite, depth), v.raw);
      return v;
    };

    const pages = indexes.map((index) => {
      const leaf = this.pages()[index];
      if (!leaf) throw new PdfCopyError("No such page.");
      const box = this.deref(leaf.get("MediaBox"));
      const size = Array.isArray(box) ? box.map((x) => asNum(this.deref(x)) ?? NaN) : [];
      if (size.length !== 4 || size.some((x) => !Number.isFinite(x)))
        throw new PdfCopyError("The page has no usable size.");
      const page: Dict = new Map();
      page.set("Type", new Name("Page"));
      // Only what is needed to draw the page. Annotations, metadata and private data stay behind.
      for (const k of ["MediaBox", "CropBox", "Rotate", "Resources", "Contents", "Group"]) {
        const v = leaf.get(k);
        if (v !== undefined) page.set(k, rewrite(v, 0));
      }
      return page;
    });
    for (const num of queue) {
      const v = this.get(num);
      const d = asDict(v);
      const type = asName(d?.get("Type"));
      if (type === "Page" || type === "Pages" || type === "Catalog")
        throw new PdfCopyError("A page's resources point into the document structure.");
      objects[(ids.get(num) ?? 1) - 1] = rewrite(v, 0);
    }
    return { pages, objects };
  }

  private rewriteDict(d: Dict, rewrite: (v: Value, depth: number) => Value, depth: number): Dict {
    const out: Dict = new Map();
    for (const [k, v] of d) {
      // Parent links lead out of the page; metadata and private data are not needed to draw it.
      if (k === "Parent" || k === "Metadata" || k === "PieceInfo" || k === "StructParents")
        continue;
      out.set(k, rewrite(v, depth + 1));
    }
    return out;
  }
}

function lastIndexOf(b: Uint8Array, s: string): number {
  const needle = Uint8Array.from(s, (c) => c.charCodeAt(0));
  outer: for (let i = b.length - needle.length; i >= 0; i--) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

const enc = new TextEncoder();

/** Serializes a value; every reference is shifted by `base`. Streams are written by the caller. */
export function serialize(v: Value, base: number): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number")
    return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e6) / 1e6);
  if (v instanceof Name)
    return (
      "/" +
      v.n.replace(
        /[^\x21-\x7e]|[#()<>[\]{}/%]/g,
        (c) => "#" + c.charCodeAt(0).toString(16).padStart(2, "0"),
      )
    );
  if (v instanceof Str)
    return "<" + Array.from(v.b, (x) => x.toString(16).padStart(2, "0")).join("") + ">";
  if (v instanceof Ref) return `${String(v.num + base)} 0 R`;
  if (Array.isArray(v)) return "[" + v.map((x) => serialize(x, base)).join(" ") + "]";
  const d = v instanceof Stream ? v.dict : v;
  const parts: string[] = [];
  for (const [k, x] of d) {
    if (v instanceof Stream && k === "Length") continue;
    parts.push(serialize(new Name(k), base) + " " + serialize(x, base));
  }
  if (v instanceof Stream) parts.push(`/Length ${String(v.raw.length)}`);
  return "<<" + parts.join(" ") + ">>";
}

/** The bytes of object `k` (1-based) of a copied page, as the indirect object with id `id`. */
export function objectBytes(v: Value, id: number, base: number): Uint8Array {
  const head = enc.encode(`${String(id)} 0 obj\n${serialize(v, base)}\n`);
  if (v instanceof Stream) {
    const open = enc.encode("stream\n");
    const close = enc.encode("\nendstream\nendobj\n");
    const out = new Uint8Array(head.length + open.length + v.raw.length + close.length);
    out.set(head);
    out.set(open, head.length);
    out.set(v.raw, head.length + open.length);
    out.set(close, head.length + open.length + v.raw.length);
    return out;
  }
  const tail = enc.encode("endobj\n");
  const out = new Uint8Array(head.length + tail.length);
  out.set(head);
  out.set(tail, head.length);
  return out;
}

export { Name, Ref, Stream, Str };
export type { Dict, Value };
