import { NER_MODEL, type PinnedModel } from "./model";

/**
 * Cache for the files of one model that only ever holds bytes whose SHA-256 matches the
 * table it is pinned to (model.ts, extended.ts). Passed to transformers.js as its custom cache.
 *
 * transformers.js swallows errors thrown by `put`, so refusing a file is done in
 * two steps: `put` stores nothing and records the failure, and the loader checks
 * `failure` after loading and aborts. Unverified bytes are therefore never kept,
 * and detection never runs on them.
 */
/** The subset of the Cache API that we use. Lets tests inject a fake. */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  delete(request: string): Promise<boolean>;
  keys(): Promise<readonly { readonly url: string }[]>;
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Splits a URL after `marker` into the file path, without query or fragment. */
function pathAfter(url: string, marker: string): string | null {
  const at = url.indexOf(marker);
  return at < 0 ? null : (url.slice(at + marker.length).split(/[?#]/, 1)[0] ?? "");
}

/**
 * Returns the SHA-256 a request URL must match, or null when the URL is not a file of the pinned
 * repository and revision.
 */
export function pinnedHash(url: string, model: PinnedModel = NER_MODEL): string | null {
  const path = pathAfter(url, `/${model.repo}/resolve/${model.revision}/`);
  return path === null ? null : (model.files[path] ?? null);
}

/**
 * transformers.js probes `.../resolve/main/tokenizer_config.json` (ignoring the
 * pinned revision) with a one-byte request to learn whether tokenizer files
 * exist. Only the existence is used, never the content. Answering that probe
 * from here keeps every network request on the pinned revision.
 */
export function isExistenceProbe(url: string, model: PinnedModel = NER_MODEL): boolean {
  const path = pathAfter(url, `/${model.repo}/resolve/main/`);
  return path !== null && path in model.files;
}

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

/** Browsers refuse a single entry of several hundred MB, so files above this size are stored in parts. */
const SPLIT_ABOVE = 200_000_000;
const PART_BYTES = 64_000_000;
/** On the entry of a split file: how many parts it has. The entry itself is empty and written last. */
const PARTS_HEADER = "x-pii-lens-parts";
const partUrl = (request: string, i: number): string => `${request}?part=${String(i)}`;

export class VerifiedModelCache {
  /** Set when a file was refused. The loader must treat the load as failed. */
  failure: IntegrityError | null = null;

  constructor(
    private readonly store: CacheLike,
    private readonly model: PinnedModel = NER_MODEL,
    private readonly splitAbove = SPLIT_ABOVE,
    private readonly partBytes = PART_BYTES,
  ) {}

  async match(request: string): Promise<Response | undefined> {
    // Metadata only, with an empty body. Anything that tried to read content
    // from it would fail loudly instead of silently using unpinned bytes.
    if (isExistenceProbe(request, this.model)) return new Response(null, { status: 200 });
    const found = await this.store.match(request);
    const parts = Number(found?.headers.get(PARTS_HEADER) ?? 0);
    if (!found || parts === 0) return found;
    const { store } = this;
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        if (next === parts) {
          controller.close();
          return;
        }
        const part = await store.match(partUrl(request, next++));
        if (!part) throw new Error("A part of the stored model is missing");
        controller.enqueue(new Uint8Array(await part.arrayBuffer()));
      },
    });
    return new Response(body, { headers: found.headers });
  }

  async put(request: string, response: Response): Promise<void> {
    const expected = pinnedHash(request, this.model);
    if (expected === null) {
      this.failure ??= new IntegrityError(`Refused an unpinned file: ${request}`);
      return;
    }
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    const actual = await sha256Hex(bytes);
    if (actual !== expected) {
      this.failure ??= new IntegrityError(
        `Checksum mismatch for ${request}: expected ${expected.slice(0, 12)}..., got ${actual.slice(0, 12)}...`,
      );
      return;
    }
    if (bytes.length <= this.splitAbove) {
      await this.store.put(request, new Response(bytes, { headers: response.headers }));
      return;
    }
    const parts = Math.ceil(bytes.length / this.partBytes);
    for (let i = 0; i < parts; i++)
      await this.store.put(
        partUrl(request, i),
        new Response(bytes.subarray(i * this.partBytes, (i + 1) * this.partBytes)),
      );
    const headers = { "content-length": String(bytes.length), [PARTS_HEADER]: String(parts) };
    await this.store.put(request, new Response(null, { headers }));
  }

  async delete(request: string): Promise<boolean> {
    return this.store.delete(request);
  }
}

/** True when every pinned file is present (so no download is needed). */
export async function hasAllFiles(
  store: CacheLike,
  model: PinnedModel = NER_MODEL,
): Promise<boolean> {
  const present = new Set<string>();
  for (const req of await store.keys()) {
    // The parts of a split file do not count: its own entry is written once they are all there.
    if (!req.url.includes("?part=") && pinnedHash(req.url, model) !== null) present.add(req.url);
  }
  const needed = Object.keys(model.files).map(
    (path) => `/${model.repo}/resolve/${model.revision}/${path}`,
  );
  return needed.every((suffix) => [...present].some((url) => url.includes(suffix)));
}
