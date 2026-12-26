import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

/**
 * Keeps model code in one place. Only the workers' shared setup, its backend adapter and the OCR
 * engine adapter may import the inference libraries, and only one hook may spawn the workers. That
 * keeps the audit surface small: reviewers read two files to see what touches
 * the model runtime.
 */
const SRC_ROOT = join(import.meta.dirname, "..");

const LIBRARY = /^(@huggingface\/|onnxruntime|tesseract\.js)/;
const MAY_IMPORT_LIBRARIES = new Set([
  "core/ner/serve.ts",
  "core/ner/transformers-backend.ts",
  // The OCR engine adapter: the only file that touches tesseract.js.
  "core/ocr/browser.ts",
]);
const MAY_SPAWN_WORKERS = new Set(["hooks/useNer.ts"]);

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

interface Findings {
  readonly libraryImports: string[];
  readonly workerSpawns: string[];
}

function scan(fileName: string, source: string): Findings {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const out: Findings = { libraryImports: [], workerSpawns: [] };
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier) &&
      LIBRARY.test(node.moduleSpecifier.text)
    ) {
      out.libraryImports.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments[0] &&
      ts.isStringLiteralLike(node.arguments[0]) &&
      LIBRARY.test(node.arguments[0].text)
    ) {
      out.libraryImports.push(node.arguments[0].text);
    }
    if (
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      (node.expression.text === "Worker" || node.expression.text === "SharedWorker")
    ) {
      out.workerSpawns.push(node.expression.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

describe("model containment", () => {
  it("scanner self-test", () => {
    expect(scan("x.ts", 'import { env } from "@huggingface/transformers";').libraryImports).toEqual(
      ["@huggingface/transformers"],
    );
    expect(scan("x.ts", 'import "onnxruntime-web/wasm";').libraryImports).toHaveLength(1);
    expect(
      scan("x.ts", 'const m = await import("@huggingface/transformers");').libraryImports,
    ).toHaveLength(1);
    expect(
      scan("x.ts", 'import w from "tesseract.js/dist/worker.min.js?url";').libraryImports,
    ).toHaveLength(1);
    expect(scan("x.ts", 'import React from "react";').libraryImports).toEqual([]);
    expect(scan("x.ts", 'new Worker(new URL("./w.ts", import.meta.url))').workerSpawns).toEqual([
      "Worker",
    ]);
  });

  const files = walk(SRC_ROOT).map((f) => ({
    rel: relative(SRC_ROOT, f).split(sep).join("/"),
    found: scan(f, readFileSync(f, "utf8")),
  }));

  it("only the worker and its adapter import inference libraries", () => {
    const offenders = files
      .filter((f) => f.found.libraryImports.length > 0 && !MAY_IMPORT_LIBRARIES.has(f.rel))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("only one hook spawns workers", () => {
    const offenders = files
      .filter((f) => f.found.workerSpawns.length > 0 && !MAY_SPAWN_WORKERS.has(f.rel))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it("the allowed files still exist (the lists cannot rot silently)", () => {
    const present = new Set(files.map((f) => f.rel));
    for (const f of [...MAY_IMPORT_LIBRARIES, ...MAY_SPAWN_WORKERS]) expect(present).toContain(f);
  });
});
