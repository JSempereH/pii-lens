import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

/**
 * End-to-end tests of the desktop app itself (WebKitGTK window, native model), driven over
 * WebDriver by tauri-driver. Not part of `npm test`: they need a display, tauri-driver and
 * WebKitWebDriver, and a release build. See desktop/README.md ("End-to-end tests").
 */
export default defineConfig({
  root: resolve(import.meta.dirname, "../.."),
  test: {
    environment: "node",
    include: ["desktop/e2e/**/*.e2e.ts"],
    testTimeout: 10 * 60 * 1000,
    hookTimeout: 5 * 60 * 1000,
    fileParallelism: false,
  },
});
