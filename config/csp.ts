/**
 * Single source of truth for the Content Security Policy.
 *
 * Used by the Vite plugin (meta tag + `_headers` file) and by the unit tests.
 *
 * Network policy (docs/decisions/0002-network-policy.md): `connect-src` is limited
 * to the app origin plus the hosts that serve the pinned NER model files. User
 * content never goes to any of them. The files are verified against pinned
 * SHA-256 hashes before use, so these hosts are trusted for availability only.
 */
export const MODEL_HOSTS: readonly string[] = [
  // Repository and small files.
  "https://huggingface.co",
  // Large files redirect to a regional CDN host (for example us.aws.cdn.hf.co).
  "https://*.hf.co",
];

export const CONNECT_SRC_ALLOWLIST: readonly string[] = ["'self'", ...MODEL_HOSTS];

export const CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  "default-src": ["'none'"],
  // 'wasm-unsafe-eval' is required for WebAssembly (ONNX runtime). No JS eval.
  "script-src": ["'self'", "'wasm-unsafe-eval'"],
  "style-src": ["'self'"],
  "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'"],
  "connect-src": CONNECT_SRC_ALLOWLIST,
  "worker-src": ["'self'", "blob:"],
  "manifest-src": ["'self'"],
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
  "object-src": ["'none'"],
};

/**
 * The desktop app (desktop/app) shows the same build in a native window. Its window talks to the
 * app's own Rust side through Tauri's IPC, which the web view addresses as these origins. They
 * never leave the computer. Only the desktop build gets them.
 */
export const DESKTOP_IPC: readonly string[] = ["ipc:", "http://ipc.localhost"];

export const DESKTOP_CSP_DIRECTIVES: Readonly<Record<string, readonly string[]>> = {
  ...CSP_DIRECTIVES,
  "connect-src": [...CONNECT_SRC_ALLOWLIST, ...DESKTOP_IPC],
};

export function buildCsp(directives = CSP_DIRECTIVES): string {
  return Object.entries(directives)
    .map(([name, values]) => `${name} ${values.join(" ")}`)
    .join("; ");
}

/** Directives that only work as HTTP headers (ignored in a meta tag). */
export const HEADER_ONLY_DIRECTIVES = ["frame-ancestors 'none'"] as const;

/**
 * With these the page is "cross-origin isolated" and WebAssembly may use several threads, which the
 * larger model needs to be bearable. Hosts that cannot send headers get one thread.
 */
export const ISOLATION_HEADERS: Readonly<Record<string, string>> = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export function buildHeadersFile(): string {
  const csp = [buildCsp(), ...HEADER_ONLY_DIRECTIVES].join("; ");
  return [
    "/*",
    `  Content-Security-Policy: ${csp}`,
    ...Object.entries(ISOLATION_HEADERS).map(([name, value]) => `  ${name}: ${value}`),
    "  Referrer-Policy: no-referrer",
    "  X-Content-Type-Options: nosniff",
    "  Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()",
    "",
  ].join("\n");
}
