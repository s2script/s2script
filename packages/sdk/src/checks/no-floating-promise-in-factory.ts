/**
 * no-floating-promise-in-factory (north-star §5.3): the load window closes when OnPluginStart (or
 * a leftover plugin() factory) settles — an unawaited promise started there races arm-at-Active
 * (init not done when handlers arm; a failure can't fail the load). Scoped to statements whose
 * innermost function IS the load-window function: handlers/helpers are outside this check's
 * contract.
 */
import ts from "typescript";
import { enclosingFunction, findLoadWindow, skipParentheses } from "./ast.ts";
import type { GateChecker, GateType } from "./checker.ts";
import { walk, type CheckFinding, type GateCheck } from "./types.ts";

const MESSAGE =
  "floating promise in OnPluginStart: the load window closes when it settles, so this async work is not covered by it — `await` it (or `void` it only if it genuinely must not gate the load).";

function isThenable(checker: GateChecker, type: GateType): boolean {
  for (const part of checker.unionParts(type)) {
    const then = checker.propertyType(part, "then");
    if (then !== undefined && checker.returnTypes(then).length > 0) return true;
  }
  return false;
}

function isAssignment(expr: ts.Expression): boolean {
  return (
    ts.isBinaryExpression(expr) &&
    expr.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    expr.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  );
}

export const noFloatingPromiseInFactory: GateCheck = {
  name: "s2script/no-floating-promise-in-factory",
  run(sf, checker) {
    const factory = findLoadWindow(sf);
    if (factory === null) return [];

    const findings: CheckFinding[] = [];
    walk(factory, (node) => {
      if (!ts.isExpressionStatement(node)) return;
      // Innermost enclosing function must be the load-window function itself.
      if (enclosingFunction(node) !== factory) return;

      const expr = skipParentheses(node.expression);
      if (ts.isAwaitExpression(expr) || ts.isVoidExpression(expr) || isAssignment(expr)) return;

      if (isThenable(checker, checker.typeAt(expr))) findings.push({ node, message: MESSAGE });
    });
    return findings;
  },
};
