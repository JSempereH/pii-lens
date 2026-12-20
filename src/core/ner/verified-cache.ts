import { NER_MODEL } from "./model";

/**
 * Cache for model files that only ever holds bytes whose SHA-256 matches the
 * pinned table in model.ts. Passed to transformers.js as its custom cache.
 *
 * transformers.js swallows errors thrown by `put`, so refusing a file is done in
 * two steps: `put` stores nothing and records the failure, and the loader checks
 * `failure` after loading and aborts. Unverified bytes are therefore never kept,
 * and detection never runs on them.
 */
export const MODEL_CACHE_NAME = "pii-lens-model-v1";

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

const files: Readonly<Record<string, string>> = NER_MODEL.files;

/**
 * Returns the SHA-256 a request URL must match, or null when the URL is not a file of the pinned
 * repository and revision.
 */
export function pinnedHash(url: string): string | null {
  const path = pathAfter(url, `/${NER_MODEL.repo}/resolve/${NER_MODEL.revision}/`);
  return path === null ? null : (files[path] ?? null);
}

/**
 * transformers.js probes `.../resolve/main/tokenizer_config.json` (ignoring the
 * pinned revision) with a one-byte request to learn whether tokenizer files
 * exist. Only the existence is used, never the content. Answering that probe
 * from here keeps every network request on the pinned revision.
 */
export function isExistenceProbe(url: string): boolean {
  const path = pathAfter(url, `/${NER_MODEL.repo}/resolve/main/`);
  return path !== null && path in files;
}

export class IntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IntegrityError";
  }
}

export class VerifiedModelCache {
  /** Set when a file was refused. The loader must treat the load as failed. */
  failure: IntegrityError | null = null;

  constructor(private readonly store: CacheLike) {}

  async match(request: string): Promise<Response | undefined> {
    // Metadata only, with an empty body. Anything that tried to read content
    // from it would fail loudly instead of silently using unpinned bytes.
    if (isExistenceProbe(request)) return new Response(null, { status: 200 });
    return this.store.match(request);
  }

  async put(request: string, response: Response): Promise<void> {
    const expected = pinnedHash(request);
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
    await this.store.put(request, new Response(bytes, { headers: response.headers }));
  }

  async delete(request: string): Promise<boolean> {
    return this.store.delete(request);
  }
}

/** True when every pinned file is present (so no download is needed). */
export async function hasAllFiles(store: CacheLike): Promise<boolean> {
  const present = new Set<string>();
  for (const req of await store.keys()) {
    if (pinnedHash(req.url) !== null) present.add(req.url);
  }
  const needed = Object.keys(files).map(
    (path) => `/${NER_MODEL.repo}/resolve/${NER_MODEL.revision}/${path}`,
  );
  return needed.every((suffix) => [...present].some((url) => url.includes(suffix)));
}
