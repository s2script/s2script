// Lint config for games/cs2/js/ — the CS2 game-package prelude.
//
// SAME GATE, SAME REASON as core/js/oxlint.config.ts, and it exists because that one did NOT cover
// this directory. A `no-undef` gate scoped to core/js was cited during review as protecting pawn.js;
// it never did. pawn.js runs in the raw context scope (not the plugin CJS wrapper), so it reaches
// core's natives as bare globals exactly like the core prelude does — and a native renamed in Rust
// would break it just as silently.
//
// The globals are DERIVED from core's own source, never hand-listed: a checked-in literal list
// drifts and turns the gate into decoration.
import { readFileSync, readdirSync } from "node:fs";
import { defineConfig } from "oxlint";
import { stripJsonComments } from "../../../packages/sdk/src/gamedata/jsonc.ts";

const root = new URL("../../../", import.meta.url);

// Scans ALL of core/src, not just v8host.rs — see the same note in core/js/oxlint.config.ts. Natives
// are moving into per-feature modules under the core-stabilization program, and a config pinned to one
// file would lose a native's global the moment its feature moved out.
const coreSrcDir = new URL("core/src/", root);
const coreSrc = readdirSync(coreSrcDir, { withFileTypes: true, recursive: true })
  .filter((e) => e.isFile() && e.name.endsWith(".rs"))
  .map((e) => readFileSync(new URL(`${e.parentPath ?? e.path}/${e.name}`, coreSrcDir), "utf8"))
  .join("\n");

// The shipped prelude is a CONCATENATION — separate files on disk, one script at runtime — which is
// why a global published by one file and read bare by another is legitimate here and invisible to a
// per-file linter.
//
// The file list is READ OUT OF the source manifest, never written here. A hand-kept copy of it shipped
// STALE in this very file's first version: it listed four of the six files the packager concatenates,
// omitting activity.js and csitem.generated.js — while carrying a comment about how hand-kept lists
// drift. Derive it, and fail loudly if the derivation stops working.
const sourceManifest = JSON.parse(stripJsonComments(readFileSync(new URL("../game-package.jsonc", import.meta.url), "utf8")));
const shipped = sourceManifest.bootstrapInputs.map((f: string) => f.replace(/^js\//, ""));
if (!shipped.length || shipped.some((f: string) => f.includes("/"))) {
  throw new Error("games/cs2/js/oxlint.config.ts: invalid bootstrapInputs in game-package.jsonc");
}
const sources = shipped
  .map((f: string) => {
    try { return readFileSync(new URL(`./${f}`, import.meta.url), "utf8"); }
    catch { return ""; }        // a generated file may be absent before codegen runs
  })
  .join("\n");

const readonlyGlobals = (names: string[]) =>
  Object.fromEntries([...new Set(names)].sort().map((n) => [n, "readonly" as const]));

const natives = [...coreSrc.matchAll(/set_(?:fast_)?native\(\s*scope\s*,\s*global_obj\s*,\s*"([^"]+)"/g)].map((m) => m[1]);
// ... and every native defined with core/src/native.rs's `native!` macro, whose fn name IS the
// native's JS name (only `native!` bodies define Rust fns named `__s2_*`).
natives.push(...[...coreSrc.matchAll(/^\s*(?:fast\s+)?fn\s+(__s2_\w+)\s*\(/gm)].map((m) => m[1]));
const extraFromRust = ["console"];   // v8host/natives.rs — set directly on the global object
// The globals these files publish and then read back bare later in the concatenated script.
//
// CONSTRAINED TO THE PACKAGE'S OWN NAMESPACE, deliberately. An unconstrained `(\w+)` capture runs
// over raw source, so it also matches inside COMMENTS, STRING LITERALS and `==`/`===` comparisons —
// which means any name mentioned in prose gets whitelisted, INCLUDING a native's. That is not
// hypothetical: `__s2_admin_can_target` was whitelisted here purely by a `===` comparison and
// `__s2_activity` purely by a comment, and with the whole mechanism removed the directory still
// linted clean — seven names admitted, none load-bearing, two of them arriving from prose.
// core/js/oxlint.config.ts constrains its capture for exactly this reason.
const selfPublished = [...sources.matchAll(/globalThis\.(__s2pkg_\w+)\s*=/g)].map((m) => m[1]);

if (natives.length === 0) {
  throw new Error("games/cs2/js/oxlint.config.ts: found no set_native globals in core/src — the regex is stale");
}

const rules = {
  "no-undef": "error",
  "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
} as const;

const preludeGlobals = readonlyGlobals([...natives, ...extraFromRust, ...selfPublished]);
const preludeGlobalsOff = Object.fromEntries(Object.keys(preludeGlobals).map((n) => [n, "off" as const]));

export default defineConfig({
  // ONLY the two rules below; oxlint's default `correctness` category stays off.
  plugins: [],
  categories: { correctness: "off" },
  // The ECMAScript builtins and nothing else: no browser, no node.
  env: { builtin: true, es2022: true },
  globals: preludeGlobals,
  options: { reportUnusedDisableDirectives: "error" },
  rules,
  // JavaScript only, as before: this config and the generated .d.ts are not prelude code.
  ignorePatterns: ["**/*.ts"],
  overrides: [
    {
      // Test files are unit-tested under node, so they legitimately reference CommonJS globals.
      // Scoped narrowly rather than adding them to the prelude's own globals, where they would
      // mask a real `require` creeping into raw-context code.
      //
      // Note that components.js itself is NOT here:
      // it is prelude-only, so a `require` creeping into it must still fail this lint.
      //
      // Override globs resolve relative to THIS file. An override's globals MERGE with the base
      // set instead of replacing it, so the prelude's natives are switched off here by name.
      files: ["components.test.js", "hudinput.test.js", "menuhud.test.js", "voterail.test.js", "hudkit-prelude.test.js", "ui.test.js", "ui-hotpath.test.js", "weapon.test.js", "gamekit.test.js", "gamekit-panels.test.js", "gamekit-sheet.test.js", "gamekit-hub.test.js", "gamekit-weapon.test.js", "gamekit-target.test.js", "gamekit-fake.js", "adapters/*.test.js", "adapters/recording-host.js"],
      globals: {
        ...preludeGlobalsOff,
        module: "readonly", require: "readonly", exports: "readonly", globalThis: "readonly",
        __dirname: "readonly",
      },
      rules,
    },
    {
      // The simulated native boundary the node tests `require`. It is the one file that keeps the
      // prelude's globals AND names `exports`. oxlint does not read `/* global */` comments, so
      // the allowance lives here.
      files: ["shared-switch-fixture.js"],
      globals: { exports: "readonly" },
    },
  ],
});
