/**
 * The residual-rule gate (north-star §5.3): the few safety checks the type system cannot carry,
 * run by `s2s build` right after the typecheck, over the typecheck gate's ALREADY-BUILT program.
 * That gives them the gate's exact module resolution with no second program, no tsconfig and no
 * node_modules dependence.
 *
 * Each check is a plain function over a source file and a {@link GateChecker}. Rule names and
 * message text are stable identifiers: docs, CI logs and searches key on them.
 */
import { relative, resolve } from "node:path";
import type ts from "typescript";
import { createGateChecker } from "./checker.ts";
import { noAwaitInRawView } from "./no-await-in-raw-view.ts";
import { noBigintInInterfacePayloads } from "./no-bigint-in-interface-payloads.ts";
import { noFloatingPromiseInFactory } from "./no-floating-promise-in-factory.ts";
import type { GateCheck } from "./types.ts";

export const GATE_CHECKS: readonly GateCheck[] = [
  noFloatingPromiseInFactory,
  noBigintInInterfacePayloads,
  noAwaitInRawView,
];

export interface CheckDiag {
  /** Absolute path of the offending file. */
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  col: number;
  rule: string;
  message: string;
}

export interface CheckResult {
  ok: boolean;
  diagnostics: CheckDiag[];
  /** Human-readable report; empty when there is nothing to say. */
  output: string;
  errorCount: number;
}

const slashed = (p: string): string => p.replace(/\\/g, "/");

/**
 * The plugin's own sources: every `.ts` file of the program that sits in the plugin directory.
 * Declaration files have no bodies for a check to fire on. `node_modules` and the top-level `dist`
 * are not the plugin's source, and dot-directories hold generated or vendored files (`.s2script/`).
 */
function ownSourceFiles(program: ts.Program, absDir: string): ts.SourceFile[] {
  const dirPrefix = slashed(absDir).replace(/\/+$/, "") + "/";
  return program.getSourceFiles().filter((sf) => {
    if (sf.isDeclarationFile) return false;
    const file = slashed(sf.fileName);
    if (!file.startsWith(dirPrefix) || !file.endsWith(".ts")) return false;
    const segments = file.slice(dirPrefix.length).split("/").slice(0, -1);
    if (segments[0] === "dist") return false; // the build's own output directory, not `src/dist/`
    return !segments.some((s) => s === "node_modules" || s.startsWith("."));
  });
}

export function formatCheckDiagnostics(diags: readonly CheckDiag[], baseDir?: string): string {
  return diags
    .map((d) => {
      const file = baseDir !== undefined ? slashed(relative(baseDir, d.file)) : d.file;
      return `${file}:${d.line}:${d.col} - error ${d.rule}: ${d.message}`;
    })
    .join("\n");
}

/** Run every gate check over the plugin's own sources in `program`. */
export function runGateChecks(
  pluginDir: string,
  program: ts.Program,
  checks: readonly GateCheck[] = GATE_CHECKS,
): CheckResult {
  const absDir = resolve(pluginDir);
  const checker = createGateChecker(program);
  const diagnostics: CheckDiag[] = [];

  for (const sf of ownSourceFiles(program, absDir)) {
    for (const check of checks) {
      for (const finding of check.run(sf, checker)) {
        const { line, character } = sf.getLineAndCharacterOfPosition(finding.node.getStart(sf));
        diagnostics.push({
          file: sf.fileName,
          line: line + 1,
          col: character + 1,
          rule: check.name,
          message: finding.message,
        });
      }
    }
  }

  diagnostics.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.col - b.col);
  return {
    ok: diagnostics.length === 0,
    diagnostics,
    output: formatCheckDiagnostics(diagnostics, absDir),
    errorCount: diagnostics.length,
  };
}
