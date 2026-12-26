import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** For tests: every literal text the source passes to a translator, `t("...")` or `tr("...")`. */
export function collectTexts(root: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) return walk(full);
      return /\.tsx?$/.test(name) && !name.includes(".test.") ? [full] : [];
    });
  for (const file of walk(root)) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && /^tr?$/.test(node.expression.getText(source))) {
        const [first] = node.arguments;
        if (first && ts.isStringLiteralLike(first)) out.set(first.text.trim(), file);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

/**
 * For tests: the sentences a core file can hand to the interface (errors, notices, check results), with
 * every variable part replaced by 7. A template with alternatives gives two: all of them taken one way
 * and all of them the other, which is how singular and plural are written.
 */
export function collectMessages(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const out = new Set<string>();
  const value = (e: ts.Expression, way: boolean): string => {
    if (ts.isStringLiteralLike(e)) return e.text;
    if (ts.isConditionalExpression(e)) return value(way ? e.whenTrue : e.whenFalse, way);
    if (ts.isTemplateExpression(e))
      return (
        e.head.text + e.templateSpans.map((s) => value(s.expression, way) + s.literal.text).join("")
      );
    return "7";
  };
  const add = (e: ts.Expression | undefined): void => {
    if (!e) return;
    if (ts.isStringLiteralLike(e) || ts.isTemplateExpression(e))
      for (const way of [true, false]) out.add(value(e, way));
  };
  const visit = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && node.expression.getText(source).endsWith("Error"))
      add(node.arguments?.[0]);
    if (
      ts.isCallExpression(node) &&
      /(notices|out|errors)\.(push|unshift)$/.test(node.expression.getText(source))
    )
      node.arguments.forEach(add);
    if (ts.isPropertyAssignment(node) && /^(message|description)$/.test(node.name.getText(source)))
      add(node.initializer);
    if (
      (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node)) &&
      node.name.getText(source) === "notices" &&
      node.initializer &&
      ts.isArrayLiteralExpression(node.initializer)
    )
      node.initializer.elements.forEach(add);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return [...out];
}
