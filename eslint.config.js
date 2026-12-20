import js from "@eslint/js";
import globals from "globals";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist",
      // The desktop build of the frontend and the Rust build output (desktop/README.md).
      "dist-desktop",
      "desktop/target",
      "scripts",
      // Benchmark scripts for the OCR evaluation, run by hand outside the project.
      "eval/ocr",
      "coverage",
      "playwright-report",
      "test-results",
      "eval/.venv",
      "eval/.model-cache",
      "scripts",
      "node_modules",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
      parserOptions: {
        projectService: { allowDefaultProject: ["eslint.config.js"] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "react-hooks": reactHooks, "react-refresh": reactRefresh },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/restrict-template-expressions": ["error", { allowNumber: true }],
      // Privacy by design: network primitives are banned in app code. The only
      // allowed exception will be the model loader (see docs/decisions/).
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message: "Network access is restricted. See docs/decisions/0002-network-policy.md.",
        },
        { name: "XMLHttpRequest", message: "Network access is restricted." },
        { name: "WebSocket", message: "Network access is restricted." },
        { name: "EventSource", message: "Network access is restricted." },
      ],
    },
  },
  {
    files: [
      "**/*.test.{ts,tsx}",
      "e2e/**/*.{ts,js}",
      "config/**/*.ts",
      "vite.config.ts",
      "playwright.config.ts",
    ],
    rules: {
      "no-restricted-globals": "off",
      // Concise `it.each(...)(name, (x) => expect(x)...)` callbacks are idiomatic in tests.
      "@typescript-eslint/no-confusing-void-expression": "off",
    },
  },
  { files: ["**/*.js"], ...tseslint.configs.disableTypeChecked },
);
