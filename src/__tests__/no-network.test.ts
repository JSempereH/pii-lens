import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

/**
 * Privacy guard. Fails if application code references any network primitive.
 *
 * It parses each file with the TypeScript compiler and inspects identifiers and
 * string literals, so comments are ignored and `window["fetch"]` style evasions
 * are still caught. Test files are exempt.
 *
 * The allowlist is empty and should stay empty. Model files are downloaded by
 * transformers.js inside the dependency (not by our code), under the CSP and
 * through a cache that only keeps files matching pinned SHA-256 hashes
 * (docs/decisions/0002 and 0005). Add a path here only with a new decision record.
 */
const ALLOWLIST: readonly string[] = [];

const BANNED = new Set([
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "sendBeacon",
  "importScripts",
  "RTCPeerConnection",
]);

const SRC_ROOT = join(import.meta.dirname, "..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

function findViolations(fileName: string, source: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    const isName =
      (ts.isIdentifier(node) && BANNED.has(node.text)) ||
      (ts.isStringLiteralLike(node) && BANNED.has(node.text));
    if (isName) {
      const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
      found.push(`${fileName}:${String(line + 1)} uses "${(node as ts.Identifier).text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

describe("no-network guard", () => {
  it("detects banned primitives (self-test of the scanner)", () => {
    expect(findViolations("x.ts", "fetch('/a')")).toHaveLength(1);
    expect(findViolations("x.ts", "window.fetch('/a')")).toHaveLength(1);
    expect(findViolations("x.ts", "globalThis['fetch']('/a')")).toHaveLength(1);
    expect(findViolations("x.ts", "navigator.sendBeacon('/a', d)")).toHaveLength(1);
    expect(findViolations("x.ts", "new WebSocket('wss://a')")).toHaveLength(1);
    expect(findViolations("x.ts", "// fetch is mentioned only in a comment\nconst a = 1;")).toEqual(
      [],
    );
  });

  it("finds no network primitives in application code", () => {
    const violations = walk(SRC_ROOT)
      .filter((f) => !ALLOWLIST.includes(relative(SRC_ROOT, f).split(sep).join("/")))
      .flatMap((f) => findViolations(relative(SRC_ROOT, f), readFileSync(f, "utf8")));
    expect(violations).toEqual([]);
  });

  it("has no external URLs in the HTML entry point", () => {
    const html = readFileSync(join(SRC_ROOT, "..", "index.html"), "utf8");
    const external = [...html.matchAll(/(?:src|href)\s*=\s*"(https?:)?\/\/[^"]+"/g)].map(
      (m) => m[0],
    );
    expect(external).toEqual([]);
  });
});
