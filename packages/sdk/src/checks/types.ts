import type ts from "typescript";
import type { GateChecker } from "./checker.ts";

/** What a check reports: where, and why. The rule name is added by the runner. */
export interface CheckFinding {
  readonly node: ts.Node;
  readonly message: string;
}

export interface GateCheck {
  /** Stable rule id, e.g. `s2script/no-await-in-raw-view`. */
  readonly name: string;
  run(sf: ts.SourceFile, checker: GateChecker): CheckFinding[];
}

/** Depth-first visit of every node under `root` (excluding `root` itself). */
export function walk(root: ts.Node, visit: (node: ts.Node) => void): void {
  const step = (node: ts.Node): void => {
    visit(node);
    node.forEachChild(step);
  };
  root.forEachChild(step);
}
