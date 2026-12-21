import type { RawCompilerOptions } from "typescript/sync";
import { projectPaths } from "./tsconfig-paths.ts";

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
  // ES2026 is what the embedded V8 (14.9) runs natively. `ESNext.Disposable` types the
  // explicit-resource-management globals (`Symbol.dispose`, `Disposable`, `DisposableStack`)
  // that `using` needs; TypeScript 7.1 still ships them under esnext, not es2026.
  target: "ES2026",
  lib: ["ES2026", "ESNext.Disposable"],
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
    target: tsMod.ScriptTarget.ES2026,
    lib: sharedCompilerOptionsJson.lib.map((l) => l.toLowerCase()),
    types: [...sharedCompilerOptionsJson.types],
    skipLibCheck: sharedCompilerOptionsJson.skipLibCheck,
  };
}

/**
 * The esbuild language target for plugin and library bundles, shared so the two never drift
 * from each other or from the typecheck `target` above.
 *
 * esbuild has no `es2026` target yet (0.28), and at `es2025` it rewrites `using` /
 * `await using` into helper calls. The embedded V8 runs both natively, so `supported.using`
 * keeps the declarations as written. Everything newer than ES2025 that esbuild can parse is
 * still lowered, which is the safe direction: the typecheck gate decides what an author may
 * write, and esbuild never passes through syntax V8 14.9 might not have.
 *
 * `pluginEsbuildOptions` adds the `tsconfigRaw` that stands in for the project's own
 * `tsconfig.json`.
 */
export const pluginEsbuildTarget = {
  target: "es2025",
  supported: { using: true },
} as const;

/**
 * The esbuild options every plugin and library bundle shares: the target above, plus a
 * `tsconfigRaw` that replaces the project's own `tsconfig.json`, which esbuild would otherwise
 * find and read by itself. That file is editor-only: the typecheck gate builds its options from
 * `sharedCompilerOptionsJson` and never reads it. Left to itself esbuild reads
 * `compilerOptions.target` from it and warns `Unrecognized target environment "ES2026"` on
 * every build of a scaffolded project.
 *
 * Two things from that file still reach the bundle, on purpose:
 *
 * - `strict`, from the shared literal and not from the file. It makes esbuild open the CommonJS
 *   bundle with `"use strict"`, so a plugin runs in strict mode as its ESM source says it
 *   should, whether or not the project has a tsconfig.json that says so.
 * - `paths` and `baseUrl`, from the file (`projectPaths`). An import that resolves only through
 *   them, typed for the gate by a hand-written `declare module`, bundled before and still does.
 *
 * Everything else is deliberately not read. In particular `useDefineForClassFields: false` is
 * ignored: the gate typechecks class fields with define semantics, and a bundle that assigned
 * them instead would run code the gate did not check.
 */
export function pluginEsbuildOptions(projectDir: string) {
  return {
    ...pluginEsbuildTarget,
    tsconfigRaw: {
      compilerOptions: { strict: sharedCompilerOptionsJson.strict, ...projectPaths(projectDir) },
    },
  };
}
