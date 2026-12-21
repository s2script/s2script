/**
 * Syntax helpers shared by the gate checks: function boundaries and the load-window locator.
 */
import ts from "typescript";

export type FunctionNode =
  | ts.ArrowFunction
  | ts.FunctionExpression
  | ts.FunctionDeclaration
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration;

/** True for any function-ish node (the nesting boundary the checks care about). */
export function isFunctionNode(n: ts.Node): n is FunctionNode {
  return (
    ts.isArrowFunction(n) ||
    ts.isFunctionExpression(n) ||
    ts.isFunctionDeclaration(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isConstructorDeclaration(n) ||
    ts.isGetAccessorDeclaration(n) ||
    ts.isSetAccessorDeclaration(n)
  );
}

/**
 * The innermost function whose body or parameters hold `node`, or null at module level.
 *
 * A method's or accessor's own name sits outside that function: `{ async [key]() {} }` evaluates
 * `key` in the enclosing scope, so a member is skipped when the walk arrives through its name.
 */
export function enclosingFunction(node: ts.Node): FunctionNode | null {
  let child: ts.Node = node;
  for (let cur: ts.Node | undefined = node.parent; cur !== undefined; child = cur, cur = cur.parent) {
    if (!isFunctionNode(cur)) continue;
    const viaName =
      (ts.isMethodDeclaration(cur) || ts.isGetAccessorDeclaration(cur) || ts.isSetAccessorDeclaration(cur)) &&
      cur.name === child;
    if (!viaName) return cur;
  }
  return null;
}

export function isAsyncFunction(fn: FunctionNode): boolean {
  return (ts.getCombinedModifierFlags(fn) & ts.ModifierFlags.Async) !== 0;
}

export function skipParentheses(expr: ts.Expression): ts.Expression {
  let e = expr;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return e;
}

export type LoadWindowNode = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration;

/** A NAMED export: `export default function OnPluginStart` is not the export the loader calls. */
function isExported(node: ts.Node): boolean {
  const flags = ts.getCombinedModifierFlags(node as ts.Declaration);
  return (flags & ts.ModifierFlags.Export) !== 0 && (flags & ts.ModifierFlags.Default) === 0;
}

/**
 * A leftover `export default plugin(<factory>)` (imported from "@s2script/sdk/plugin" or the root
 * barrel). Import-source matching (not scope analysis) keeps it simple; shadowing `plugin` between
 * the import and the export is not a pattern worth chasing.
 */
export function findFactory(sf: ts.SourceFile): LoadWindowNode | null {
  let pluginLocal: string | null = null;
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const source = stmt.moduleSpecifier.text;
    if (source !== "@s2script/sdk/plugin" && source !== "@s2script/sdk") continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings === undefined || !ts.isNamedImports(bindings)) continue;
    for (const spec of bindings.elements) {
      if ((spec.propertyName ?? spec.name).text === "plugin") pluginLocal = spec.name.text;
    }
  }
  if (pluginLocal === null) return null;

  for (const stmt of sf.statements) {
    if (!ts.isExportAssignment(stmt) || stmt.isExportEquals === true) continue;
    const d = stmt.expression;
    if (ts.isCallExpression(d) && ts.isIdentifier(d.expression) && d.expression.text === pluginLocal) {
      const a = d.arguments[0];
      if (a !== undefined && (ts.isArrowFunction(a) || ts.isFunctionExpression(a))) return a;
    }
  }
  return null;
}

/** `export function OnPluginStart` / `export const OnPluginStart = <function>`. */
export function findOnPluginStart(sf: ts.SourceFile): LoadWindowNode | null {
  for (const stmt of sf.statements) {
    if (ts.isFunctionDeclaration(stmt) && isExported(stmt) && stmt.name?.text === "OnPluginStart") {
      return stmt;
    }
    if (ts.isVariableStatement(stmt) && isExported(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === "OnPluginStart" &&
          decl.initializer !== undefined &&
          (ts.isArrowFunction(decl.initializer) || ts.isFunctionExpression(decl.initializer))
        ) {
          return decl.initializer;
        }
      }
    }
  }
  return null;
}

/** Load-window body: a leftover `plugin()` factory, or `export function OnPluginStart`. */
export function findLoadWindow(sf: ts.SourceFile): LoadWindowNode | null {
  return findFactory(sf) ?? findOnPluginStart(sf);
}
