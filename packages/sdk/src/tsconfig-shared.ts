import type { RawCompilerOptions } from "typescript/sync";

/**
 * The single source of truth for the plugin compiler-options shape, shared by the typecheck
 * gate (`typecheck.ts`, which needs the compiler API's enum form) and `s2s create`'s
 * scaffolded `tsconfig.json` (which needs the plain-JSON string form an editor's tsserver reads).
 * Keeping one literal here means the two can never drift (design plan Task 6).
 */
export const sharedCompilerOptionsJson = {
  strict: true,
  noEmit: true,
  moduleResolution: "bundler",
  module: "ESNext",
  target: "ES2024",
  lib: ["ES2024"],
  types: [],
  skipLibCheck: true,
  allowImportingTsExtensions: true,
} as const;

/** Map `sharedCompilerOptionsJson` to the option form the TypeScript 7 API (`typescript/sync`)
 *  expects. Takes the module's enums as a parameter so this file itself never imports
 *  TypeScript at the value level (the JSON form above must stay import-free for `create.ts`'s
 *  plain scaffolding). */
export function sharedSyncOptions(
  tsMod: Pick<typeof import("typescript/sync"), "ModuleKind" | "ModuleResolutionKind" | "ScriptTarget">
): RawCompilerOptions {
  return {
    strict: sharedCompilerOptionsJson.strict,
    noEmit: sharedCompilerOptionsJson.noEmit,
    allowImportingTsExtensions: sharedCompilerOptionsJson.allowImportingTsExtensions,
    moduleResolution: tsMod.ModuleResolutionKind.Bundler,
    module: tsMod.ModuleKind.ESNext,
    target: tsMod.ScriptTarget.ES2024,
    lib: sharedCompilerOptionsJson.lib.map((l) => l.toLowerCase()),
    types: [...sharedCompilerOptionsJson.types],
    skipLibCheck: sharedCompilerOptionsJson.skipLibCheck,
  };
}
