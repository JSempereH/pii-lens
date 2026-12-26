import { defineConfig, type Plugin } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import {
  buildCsp,
  buildHeadersFile,
  DESKTOP_CSP_DIRECTIVES,
  ISOLATION_HEADERS,
} from "./config/csp.ts";

/**
 * Injects the CSP meta tag into the production build only (the dev server
 * needs inline HMR scripts) and emits a `_headers` file for Cloudflare Pages.
 */
function cspPlugin(desktop: boolean): Plugin {
  return {
    name: "pii-lens-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: {
            "http-equiv": "Content-Security-Policy",
            content: desktop ? buildCsp(DESKTOP_CSP_DIRECTIVES) : buildCsp(),
          },
          injectTo: "head-prepend",
        },
      ];
    },
    generateBundle() {
      // Hosting headers are for the web build only.
      if (!desktop)
        this.emitFile({ type: "asset", fileName: "_headers", source: buildHeadersFile() });
    },
  };
}

/**
 * transformers.js references an unused default runtime (the asyncify build,
 * 27 MB) that Vite would copy into the output. We always pass explicit paths to
 * the jsep build (src/core/ner/worker.ts), so the default is dead weight.
 * The model e2e tests prove the app works without it.
 */
function dropUnusedRuntime(): Plugin {
  return {
    name: "pii-lens-drop-unused-runtime",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const name of Object.keys(bundle)) {
        if (/ort-wasm-simd-threaded\.asyncify-.*\.wasm$/.test(name))
          Reflect.deleteProperty(bundle, name);
      }
    },
  };
}

// `--mode desktop` builds for the desktop app (desktop/app): the same app with Tauri's IPC allowed.
export default defineConfig(({ mode }) => ({
  // Relative base so the same build works on GitHub Pages sub-paths and Cloudflare Pages.
  base: "./",
  plugins: [react(), tailwindcss(), cspPlugin(mode === "desktop"), dropUnusedRuntime()],
  // The model worker is an ES module worker: the ONNX runtime loader is a dynamic import.
  worker: { format: "es" },
  build: {
    target: "es2022",
    // Never inline assets as data: URIs, keeps font-src and img-src strict.
    assetsInlineLimit: 0,
  },
  // `npm run preview` behaves like a host that reads `_headers`; PLAIN_HOST=1 like one that does not.
  preview: { headers: process.env.PLAIN_HOST ? {} : { ...ISOLATION_HEADERS } },
  test: {
    globals: true,
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    // Longer than the wait for an element (src/test-setup.ts), so that one reports what is missing.
    testTimeout: 15_000,
    include: ["src/**/*.test.{ts,tsx}", "config/**/*.test.ts"],
    coverage: { provider: "v8" },
  },
}));
