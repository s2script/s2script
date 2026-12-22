// Typecheck a snippet the way an editor would see it, for the contract tests.
import { resolve } from "node:path";
import { formatDiagnostics } from "typescript/sync";
import { createFileSystemLayer } from "typescript/fs";
import { tsApi } from "../src/tsapi.ts";

/** Compiler options from a tsconfig file. A `baseUrl`, which TypeScript 7 no longer accepts, is
 *  folded into absolute `paths` so the same test passes whether or not the config still has one. */
export function configOptions(configPath) {
  const parsed = tsApi().parseConfigFile(configPath);
  if (parsed.errors.length) throw new Error(formatDiagnostics(parsed.errors, tsApi()));
  const { baseUrl, paths, ...options } = parsed.options;
  if (baseUrl === undefined || paths === undefined) return parsed.options;
  return {
    ...options,
    paths: Object.fromEntries(Object.entries(paths).map(([from, to]) => [from, to.map((p) => resolve(baseUrl, p))])),
  };
}

/**
 * Every diagnostic for a program over `rootFiles`. `virtual` maps absolute file names to source
 * text for files that are not on disk.
 */
export function typecheck(rootFiles, compilerOptions, virtual = {}) {
  const snapshot = tsApi().createSnapshot({
    fileSystem: createFileSystemLayer(Object.entries(virtual)),
    createPrograms: [{ rootFiles, compilerOptions }],
  });
  try {
    const program = snapshot.operation.createdPrograms[0];
    return [
      ...program.getGlobalDiagnostics(),
      ...program.getSyntacticDiagnostics(),
      ...program.getSemanticDiagnostics(),
    ];
  } finally {
    snapshot.dispose();
  }
}

/** Diagnostics as `file(line,col): error TSnnnn: message` lines, for assertion messages. */
export function format(diagnostics) {
  return formatDiagnostics(diagnostics, tsApi());
}
