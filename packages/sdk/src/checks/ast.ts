/**
 * Syntax helpers shared by the gate checks: function boundaries and the load-window locator.
 */
import {
  ModifierFlags,
  getCombinedModifierFlags,
  isArrowFunction,
  isCallExpression,
  isConstructorDeclaration,
  isExportAssignment,
  isFunctionDeclaration,
  isFunctionExpression,
  isGetAccessorDeclaration,
  isIdentifier,
  isImportDeclaration,
  isMethodDeclaration,
  isNamedImports,
  isParenthesizedExpression,
  isSetAccessorDeclaration,
  isStringLiteral,
  isVariableStatement,
  type ArrowFunction,
  type ConstructorDeclaration,
  type Declaration,
  type Expression,
  type FunctionDeclaration,
  type FunctionExpression,
  type GetAccessorDeclaration,
  type MethodDeclaration,
  type Node,
  type SetAccessorDeclaration,
  type SourceFile,
} from "typescript/ast";

export type FunctionNode =
  | ArrowFunction
  | FunctionExpression
  | FunctionDeclaration
  | MethodDeclaration
  | ConstructorDeclaration
  | GetAccessorDeclaration
  | SetAccessorDeclaration;

/** True for any function-ish node (the nesting boundary the checks care about). */
export function isFunctionNode(n: Node): n is FunctionNode {
  return (
    isArrowFunction(n) ||
    isFunctionExpression(n) ||
    isFunctionDeclaration(n) ||
    isMethodDeclaration(n) ||
    isConstructorDeclaration(n) ||
    isGetAccessorDeclaration(n) ||
    isSetAccessorDeclaration(n)
  );
}

/**
 * The innermost function whose body or parameters hold `node`, or null at module level.
 *
 * A method's or accessor's own name sits outside that function: `{ async [key]() {} }` evaluates
 * `key` in the enclosing scope, so a member is skipped when the walk arrives through its name.
 */
export function enclosingFunction(node: Node): FunctionNode | null {
  let child: Node = node;
  for (let cur: Node | undefined = node.parent; cur !== undefined; child = cur, cur = cur.parent) {
    if (!isFunctionNode(cur)) continue;
    const viaName =
      (isMethodDeclaration(cur) || isGetAccessorDeclaration(cur) || isSetAccessorDeclaration(cur)) &&
      cur.name === child;
    if (!viaName) return cur;
  }
  return null;
}

export function isAsyncFunction(fn: FunctionNode): boolean {
  return (getCombinedModifierFlags(fn) & ModifierFlags.Async) !== 0;
}

export function skipParentheses(expr: Expression): Expression {
  let e = expr;
  while (isParenthesizedExpression(e)) e = e.expression;
  return e;
}

export type LoadWindowNode = ArrowFunction | FunctionExpression | FunctionDeclaration;

/** A NAMED export: `export default function OnPluginStart` is not the export the loader calls. */
function isExported(node: Node): boolean {
  const flags = getCombinedModifierFlags(node as Declaration);
  return (flags & ModifierFlags.Export) !== 0 && (flags & ModifierFlags.Default) === 0;
}

/**
 * A leftover `export default plugin(<factory>)` (imported from "@s2script/sdk/plugin" or the root
 * barrel). Import-source matching (not scope analysis) keeps it simple; shadowing `plugin` between
 * the import and the export is not a pattern worth chasing.
 */
export function findFactory(sf: SourceFile): LoadWindowNode | null {
  let pluginLocal: string | null = null;
  for (const stmt of sf.statements) {
    if (!isImportDeclaration(stmt) || !isStringLiteral(stmt.moduleSpecifier)) continue;
    const source = stmt.moduleSpecifier.text;
    if (source !== "@s2script/sdk/plugin" && source !== "@s2script/sdk") continue;
    const bindings = stmt.importClause?.namedBindings;
    if (bindings === undefined || !isNamedImports(bindings)) continue;
    for (const spec of bindings.elements) {
      if ((spec.propertyName ?? spec.name).text === "plugin") pluginLocal = spec.name.text;
    }
  }
  if (pluginLocal === null) return null;

  for (const stmt of sf.statements) {
    if (!isExportAssignment(stmt) || stmt.isExportEquals === true) continue;
    const d = stmt.expression;
    if (isCallExpression(d) && isIdentifier(d.expression) && d.expression.text === pluginLocal) {
      const a = d.arguments[0];
      if (a !== undefined && (isArrowFunction(a) || isFunctionExpression(a))) return a;
    }
  }
  return null;
}

/** `export function OnPluginStart` / `export const OnPluginStart = <function>`. */
export function findOnPluginStart(sf: SourceFile): LoadWindowNode | null {
  for (const stmt of sf.statements) {
    if (isFunctionDeclaration(stmt) && isExported(stmt) && stmt.name?.text === "OnPluginStart") {
      return stmt;
    }
    if (isVariableStatement(stmt) && isExported(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (
          isIdentifier(decl.name) &&
          decl.name.text === "OnPluginStart" &&
          decl.initializer !== undefined &&
          (isArrowFunction(decl.initializer) || isFunctionExpression(decl.initializer))
        ) {
          return decl.initializer;
        }
      }
    }
  }
  return null;
}

/** Load-window body: a leftover `plugin()` factory, or `export function OnPluginStart`. */
export function findLoadWindow(sf: SourceFile): LoadWindowNode | null {
  return findFactory(sf) ?? findOnPluginStart(sf);
}
