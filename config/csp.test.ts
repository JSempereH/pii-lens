import {
  buildCsp,
  buildHeadersFile,
  CONNECT_SRC_ALLOWLIST,
  CSP_DIRECTIVES,
  DESKTOP_CSP_DIRECTIVES,
  DESKTOP_IPC,
  MODEL_HOSTS,
} from "./csp";

describe("Content Security Policy", () => {
  const csp = buildCsp();

  it("denies everything by default", () => {
    expect(csp).toMatch(/^default-src 'none';/);
  });

  it("never allows JS eval or inline scripts", () => {
    const script = CSP_DIRECTIVES["script-src"] ?? [];
    expect(script).not.toContain("'unsafe-eval'");
    expect(script).not.toContain("'unsafe-inline'");
    expect(script).toContain("'wasm-unsafe-eval'");
  });

  it("restricts network connections to an explicit allowlist", () => {
    const connect = CSP_DIRECTIVES["connect-src"] ?? [];
    expect(connect).toEqual(CONNECT_SRC_ALLOWLIST);
    expect(connect).not.toContain("*");
    expect(connect).not.toContain("https:");
    expect(connect).not.toContain("http:");
  });

  it("allows only our origin and the model hosts, all over https", () => {
    const connect = CSP_DIRECTIVES["connect-src"] ?? [];
    expect(connect).toEqual(["'self'", "https://huggingface.co", "https://*.hf.co"]);
    for (const host of MODEL_HOSTS) expect(host).toMatch(/^https:\/\/(\*\.)?[a-z.]+$/);
  });

  it("does not allow blob: or data: scripts or remote scripts", () => {
    expect(CSP_DIRECTIVES["script-src"]).toEqual(["'self'", "'wasm-unsafe-eval'"]);
  });

  it("blocks form posts, plugins and base tag injection", () => {
    expect(csp).toContain("form-action 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).toContain("base-uri 'none'");
  });

  it("emits a _headers file carrying frame-ancestors", () => {
    const headers = buildHeadersFile();
    expect(headers).toContain("Content-Security-Policy:");
    expect(headers).toContain("frame-ancestors 'none'");
    expect(headers).toContain("Referrer-Policy: no-referrer");
    expect(headers).toContain("  Cross-Origin-Embedder-Policy: require-corp");
  });
});

describe("Content Security Policy of the desktop build", () => {
  it("adds only Tauri's local IPC origins, and only to connect-src", () => {
    expect(DESKTOP_CSP_DIRECTIVES["connect-src"]).toEqual([
      ...CONNECT_SRC_ALLOWLIST,
      ...DESKTOP_IPC,
    ]);
    for (const [name, values] of Object.entries(CSP_DIRECTIVES))
      if (name !== "connect-src") expect(DESKTOP_CSP_DIRECTIVES[name]).toEqual(values);
  });

  it("keeps the web build free of them", () => {
    for (const origin of DESKTOP_IPC) expect(buildCsp()).not.toContain(origin);
  });
});
