// Syntax trees without a program, for the SDK tools that only read source structure.
import { type Diagnostic, ModuleKind, ScriptKind, ScriptTarget } from "typescript/sync";
import type { SourceFile } from "typescript/ast";
import { tsApi } from "./tsapi.ts";

/** How `parseSource` should read a file whose extension does not say. */
export type SourceKind = "ts" | "json";

/**
 * Parse one file's text into a syntax tree, without a program or a checker. The file does not
 * have to exist. Nodes carry `parent`, and the tree stays readable after this returns: the
 * client decodes it from a buffer it owns, so the server-side copy is released straight away.
 */
export function parseSource(fileName: string, text: string, kind?: SourceKind): SourceFile {
  const options = kind === "json" ? { scriptKind: ScriptKind.JSON } : kind === "ts" ? { scriptKind: ScriptKind.TS } : undefined;
  const lease = tsApi().createSourceFile(fileName, text, options);
  const file = lease.sourceFile;
  lease.dispose();
  return file;
}

/**
 * Whether the text has syntax errors when read as `fileName`'s language. A standalone tree
 * carries no parse diagnostics in TypeScript 7, so this asks for a transpile, which reports
 * syntax errors only and never resolves or checks anything.
 */
export function hasSyntaxErrors(fileName: string, text: string): boolean {
  const out = tsApi().transpileModule(text, { fileName, reportDiagnostics: true, compilerOptions: { allowJs: true } });
  return (out.diagnostics?.length ?? 0) > 0;
}

/**
 * Strip the types from one TypeScript module and emit it as CommonJS, for running a plugin's
 * source in a `node:vm` context. Nothing is resolved or checked; `diagnostics` holds syntax
 * errors only.
 */
export function transpileToCommonJs(text: string, fileName = "module.ts"): { outputText: string; diagnostics: readonly Diagnostic[] } {
  const out = tsApi().transpileModule(text, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 },
  });
  return { outputText: out.outputText, diagnostics: out.diagnostics ?? [] };
}

/** The node predicates and `SyntaxKind`, for the repo's root scripts: they get the SDK's
 *  TypeScript through this module, whatever npm hoists to the repo root. */
export * as ast from "typescript/ast";
