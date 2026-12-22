/**
 * no-await-in-raw-view (north-star §5.3; standing constraint: raw-live views are block-scoped and
 * cannot cross `await`). Precise "used after an await" dataflow is loop-hostile, so the check
 * enforces the teachable superset: a raw-view-typed value may NEVER be referenced inside an
 * async function at all — copy the fields you need into plain values first. Symbol-name keyed
 * (RAW_VIEW_TYPES) so future views join with one line.
 */
import {
  isIdentifier,
  isImportSpecifier,
  isTypeReferenceNode,
} from "typescript/ast";
import { enclosingFunction, isAsyncFunction } from "./ast.ts";
import { walk, type CheckFinding, type GateCheck } from "./types.ts";

const RAW_VIEW_TYPES: ReadonlySet<string> = new Set(["UserCmdView"]);

const message = (type: string): string =>
  `a ${type} is a tick-scoped raw view: inside an async function it can outlive its tick and read/write nothing (or garbage). Copy the fields you need into plain values BEFORE going async.`;

export const noAwaitInRawView: GateCheck = {
  name: "s2script/no-await-in-raw-view",
  run(sf, checker) {
    const findings: CheckFinding[] = [];
    walk(sf, (node) => {
      if (!isIdentifier(node)) return;

      // Innermost enclosing function must be async. (A node outside any function yields none and
      // is correctly not reported.)
      const fn = enclosingFunction(node);
      if (fn === null || !isAsyncFunction(fn)) return;

      // Skip pure type positions (import type / annotations) — they carry no runtime value.
      if (isTypeReferenceNode(node.parent) || isImportSpecifier(node.parent)) return;

      const t = checker.typeAt(node);
      const name = checker.symbolName(t) ?? checker.aliasName(t);
      if (name !== undefined && RAW_VIEW_TYPES.has(name)) {
        findings.push({ node, message: message(name) });
      }
    });
    return findings;
  },
};
