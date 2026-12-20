import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

/** Runs the evaluation harness with the repository's real TypeScript detectors. Not part of `npm test`. */
export default defineConfig({
  root: resolve(import.meta.dirname, ".."),
  test: {
    environment: "node",
    include: ["eval/harness/**/*.eval.ts"],
    testTimeout: 6 * 60 * 60 * 1000,
    hookTimeout: 60 * 60 * 1000,
    reporters: ["dot"],
    silent: true,
  },
});
