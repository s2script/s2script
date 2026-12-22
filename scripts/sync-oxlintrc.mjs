#!/usr/bin/env node
// Writes the repo's own .oxlintrc.json from the SDK's recommended oxlint config — the same
// export `s2s create` writes into a scaffold — so the repo lints itself with exactly what it
// recommends. The only repo-specific part is the ignore list below.
//
//   node --experimental-strip-types scripts/sync-oxlintrc.mjs           # rewrite the file
//
// packages/sdk/test/oxlint-root-config.test.mjs fails when the checked-in file differs from
// what this module produces, so a rule added to the SDK list cannot be forgotten here.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { oxlintrcJson } from "../packages/sdk/src/lint/oxlint-recommended.ts";

/** Repo paths the root config leaves alone, each with its reason. Resolved by oxlint relative to
 *  the config file (the repo root). */
export const REPO_OXLINT_IGNORES = Object.freeze([
  // Declarations: the shipped .d.ts surface and every generated one. Nothing in them executes.
  "**/*.d.ts",
  // Codegen output (schema accessors, ABI tables, phrase keys): fixed by fixing the generator.
  "**/*.generated.*",
  // The preludes run in a bare V8 context and have their own configs with Rust-derived globals
  // (scripts/check-core-js-lint.sh).
  "core/js/",
  "games/cs2/js/",
  // Test inputs that are wrong ON PURPOSE: the gate tests assert the build rejects them.
  "packages/sdk/test/fixtures/lint-violation/",
  "packages/sdk/test/fixtures/interop/invalid/",
]);

export const ROOT_OXLINTRC = fileURLToPath(new URL("../.oxlintrc.json", import.meta.url));

/** The exact text the checked-in .oxlintrc.json must have. */
export function rootOxlintrc() {
  return oxlintrcJson({ ignorePatterns: REPO_OXLINT_IGNORES });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(ROOT_OXLINTRC, rootOxlintrc());
  console.log("wrote .oxlintrc.json");
}
