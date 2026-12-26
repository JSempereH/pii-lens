import { describe, expect, it } from "vitest";
import { NER_MODEL } from "./model";
import {
  hasAllFiles,
  IntegrityError,
  isExistenceProbe,
  pinnedHash,
  sha256Hex,
  VerifiedModelCache,
  type CacheLike,
} from "./verified-cache";

class FakeStore implements CacheLike {
  readonly map = new Map<string, Response>();
  match(request: string): Promise<Response | undefined> {
    return Promise.resolve(this.map.get(request)?.clone());
  }
  put(request: string, response: Response): Promise<void> {
    this.map.set(request, response);
    return Promise.resolve();
  }
  delete(request: string): Promise<boolean> {
    return Promise.resolve(this.map.delete(request));
  }
  keys(): Promise<readonly { url: string }[]> {
    return Promise.resolve([...this.map.keys()].map((url) => ({ url })));
  }
}

const url = (path: string): string =>
  `https://huggingface.co/${NER_MODEL.repo}/resolve/${NER_MODEL.revision}/${path}`;

describe("sha256Hex", () => {
  it("matches the known digest of 'abc'", async () => {
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("pinnedHash", () => {
  it("accepts pinned files of the pinned revision", () => {
    expect(pinnedHash(url("tokenizer.json"))).toBe(NER_MODEL.files["tokenizer.json"]);
    expect(pinnedHash(url("onnx/model_quantized.onnx?download=1"))).toBe(
      NER_MODEL.files["onnx/model_quantized.onnx"],
    );
  });

  it("rejects other revisions, repositories and files", () => {
    expect(pinnedHash(url("evil.bin"))).toBeNull();
    expect(
      pinnedHash(`https://huggingface.co/${NER_MODEL.repo}/resolve/main/tokenizer.json`),
    ).toBeNull();
    expect(
      pinnedHash(`https://huggingface.co/other/repo/resolve/${NER_MODEL.revision}/tokenizer.json`),
    ).toBeNull();
  });
});

describe("existence probe of the unpinned branch", () => {
  const main = (path: string): string =>
    `https://huggingface.co/${NER_MODEL.repo}/resolve/main/${path}`;

  it("recognises only pinned file names on the main branch of our repository", () => {
    expect(isExistenceProbe(main("tokenizer_config.json"))).toBe(true);
    expect(isExistenceProbe(main("other.bin"))).toBe(false);
    expect(isExistenceProbe(url("tokenizer_config.json"))).toBe(false);
    expect(
      isExistenceProbe("https://huggingface.co/other/repo/resolve/main/tokenizer_config.json"),
    ).toBe(false);
  });

  it("is answered with an empty 200 and never stored or fetched", async () => {
    const store = new FakeStore();
    const cache = new VerifiedModelCache(store);
    const res = await cache.match(main("tokenizer_config.json"));
    expect(res?.status).toBe(200);
    expect(await res?.text()).toBe("");
    expect(store.map.size).toBe(0);
  });

  it("does not answer for real content requests on main", async () => {
    const cache = new VerifiedModelCache(new FakeStore());
    expect(await cache.match(main("onnx/other.onnx"))).toBeUndefined();
  });
});

describe("VerifiedModelCache", () => {
  // The real pinned files are large, so these tests pin a tiny file by temporarily
  // patching the table. The production table is checked in model.test.ts.
  function withPinnedBytes(bytes: Uint8Array<ArrayBuffer>, run: (path: string) => Promise<void>) {
    return async () => {
      const files = NER_MODEL.files as Record<string, string>;
      const original = files["config.json"] ?? "";
      files["config.json"] = await sha256Hex(bytes);
      try {
        await run("config.json");
      } finally {
        files["config.json"] = original;
      }
    };
  }

  const good = new TextEncoder().encode('{"ok":true}');

  it(
    "stores a file whose hash matches",
    withPinnedBytes(good, async (path) => {
      const store = new FakeStore();
      const cache = new VerifiedModelCache(store);
      await cache.put(url(path), new Response(good));
      expect(cache.failure).toBeNull();
      expect(await (await cache.match(url(path)))?.text()).toBe('{"ok":true}');
    }),
  );

  it(
    "refuses and does not store a file whose hash differs",
    withPinnedBytes(good, async (path) => {
      const store = new FakeStore();
      const cache = new VerifiedModelCache(store);
      await cache.put(url(path), new Response(new TextEncoder().encode('{"ok":false}')));
      expect(cache.failure).toBeInstanceOf(IntegrityError);
      expect(cache.failure?.message).toMatch(/mismatch/i);
      expect(store.map.size).toBe(0);
    }),
  );

  it("refuses and does not store an unpinned file", async () => {
    const store = new FakeStore();
    const cache = new VerifiedModelCache(store);
    await cache.put("https://example.com/model.onnx", new Response("x"));
    expect(cache.failure?.message).toMatch(/unpinned/i);
    expect(store.map.size).toBe(0);
  });

  it("keeps the first failure", async () => {
    const cache = new VerifiedModelCache(new FakeStore());
    await cache.put("https://a.test/1", new Response("x"));
    const first = cache.failure;
    await cache.put("https://b.test/2", new Response("y"));
    expect(cache.failure).toBe(first);
  });
});

describe("hasAllFiles", () => {
  const everyUrl = Object.keys(NER_MODEL.files).map(url);

  it("is true only when every pinned file is cached", async () => {
    const store = new FakeStore();
    expect(await hasAllFiles(store)).toBe(false);
    const last = everyUrl.at(-1) ?? "";
    for (const u of everyUrl.slice(0, -1)) await store.put(u, new Response("x"));
    expect(await hasAllFiles(store)).toBe(false);
    await store.put(last, new Response("x"));
    expect(await hasAllFiles(store)).toBe(true);
  });
});

describe("files too large for one cache entry", () => {
  const bytes = new TextEncoder().encode("0123456789");
  const setup = async () => {
    const model = {
      ...NER_MODEL,
      files: { "big.bin": await sha256Hex(bytes) },
    };
    const store = new FakeStore();
    return { model, store, cache: new VerifiedModelCache(store, model, 5, 4) };
  };

  it("are stored in parts and read back whole", async () => {
    const { model, store, cache } = await setup();
    await cache.put(url("big.bin"), new Response(bytes));
    expect(cache.failure).toBeNull();
    expect(store.map.size).toBe(4);
    expect(await hasAllFiles(store, model)).toBe(true);
    const back = await cache.match(url("big.bin"));
    expect(back?.headers.get("content-length")).toBe("10");
    expect(await back?.text()).toBe("0123456789");
  });

  it("are not taken for stored when writing stopped halfway", async () => {
    const { model, store, cache } = await setup();
    await cache.put(url("big.bin"), new Response(bytes));
    store.map.delete(url("big.bin"));
    expect(await hasAllFiles(store, model)).toBe(false);
    expect(await cache.match(url("big.bin"))).toBeUndefined();
  });

  it("are refused whole when the hash differs", async () => {
    const { store, cache } = await setup();
    await cache.put(url("big.bin"), new Response("012345678X"));
    expect(cache.failure).toBeInstanceOf(IntegrityError);
    expect(store.map.size).toBe(0);
  });
});
