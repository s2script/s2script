/**
 * ES2026 for plugins: `examples/es2026-plugin` typechecks against the shared compiler options
 * and bundles with `using` left as written.
 *
 * The bundle is also the fixture the core's in-isolate test loads
 * (core/src/v8host/tests/es2026.rs), which is what proves the emitted code runs on the
 * embedded V8. So this test pins the bundle to the committed fixture; after an intended change
 * to the example or to esbuild, regenerate it with
 *
 *   S2_UPDATE_FIXTURES=1 node --experimental-strip-types --no-warnings --test test/es2026.test.mjs
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync, mkdirSync, cpSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildPlugin } from "../src/build.ts";
import { typecheckPlugin, formatDiagnostics } from "../src/typecheck/typecheck.ts";
import { sharedCompilerOptionsJson, pluginEsbuildTarget, pluginEsbuildOptions } from "../src/tsconfig-shared.ts";
import { openZip } from "./zip.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const packagesDir = join(repoRoot, "packages");
const example = join(repoRoot, "examples", "es2026-plugin");
const fixture = join(repoRoot, "core", "src", "v8host", "tests", "fixtures", "es2026-plugin.js");

/** A copy of the example with the tsconfig.json a scaffold writes (the repo's own extends a
 *  file that is not beside the copy), so the test never writes a dist/ into the repo. */
function exampleCopy() {
  const dir = mkdtempSync(join(tmpdir(), "s2-es2026-"));
  cpSync(example, dir, { recursive: true, filter: (src) => !/dist$/.test(src) });
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: sharedCompilerOptionsJson }));
  return dir;
}

/** The example's bundle. esbuild's `// <path>` module comment is rewritten because it names the
 *  temporary directory. */
async function bundle() {
  const js = openZip(await buildPlugin(exampleCopy(), packagesDir)).readAsText("plugin.js");
  return js.replace(/^\/\/ .*src\/plugin\.ts$/m, "// examples/es2026-plugin/src/plugin.ts");
}

/** Run `call` (an expression over the build modules) in a child process and return everything
 *  it wrote to stderr. esbuild's native process writes its warnings straight to the inherited
 *  stderr, so only a child process can capture them. */
function stderrOf(call) {
  const script = `
    const { buildPlugin } = await import(${JSON.stringify(join(here, "..", "src", "build.ts"))});
    const { buildLibrary } = await import(${JSON.stringify(join(here, "..", "src", "build-library.ts"))});
    await ${call};
  `;
  const r = spawnSync(process.execPath,
    ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script],
    { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stderr;
}

test("the shared options are ES2026 with the disposable lib", () => {
  assert.equal(sharedCompilerOptionsJson.target, "ES2026");
  assert.deepEqual(sharedCompilerOptionsJson.lib, ["ES2026", "ESNext.Disposable"]);
  assert.equal(pluginEsbuildTarget.supported.using, true);
  // Bundles are strict because the gate is, not because a tsconfig.json happens to say so.
  const bare = mkdtempSync(join(tmpdir(), "s2-es2026-none-"));
  assert.deepEqual(pluginEsbuildOptions(bare).tsconfigRaw, { compilerOptions: { strict: true } });
});

test("the example typechecks: using, Map.getOrInsert, Math.sumPrecise, Iterator.concat", () => {
  const { diagnostics } = typecheckPlugin(example, { packagesDir });
  assert.equal(formatDiagnostics(diagnostics), "");
});

test("the bundle keeps `using` as written and matches the fixture core loads", async () => {
  const js = await bundle();
  assert.match(js, /\busing _outer = /, "`using` must reach V8 as a declaration");
  assert.doesNotMatch(js, /__using|__callDispose/, "esbuild must not lower `using` to helpers");
  assert.ok(js.startsWith('"use strict";'), "the bundle must run in strict mode");
  for (const call of ["getOrInsert(", "Math.sumPrecise(", "Iterator.concat("]) {
    assert.ok(js.includes(call), `bundle should call ${call}`);
  }
  if (process.env.S2_UPDATE_FIXTURES) writeFileSync(fixture, js);
  assert.equal(
    js,
    readFileSync(fixture, "utf8"),
    "core/src/v8host/tests/fixtures/es2026-plugin.js is stale; rerun this test with S2_UPDATE_FIXTURES=1",
  );
});

test("a project whose tsconfig.json says target ES2026 builds with no esbuild warning", () => {
  // esbuild has no ES2026 target and would warn `Unrecognized target environment "ES2026"` on
  // every build if it read the project's tsconfig.json, which is what a scaffold writes.
  const plugin = exampleCopy();
  assert.equal(stderrOf(`buildPlugin(${JSON.stringify(plugin)}, ${JSON.stringify(packagesDir)})`), "");

  const lib = mkdtempSync(join(tmpdir(), "s2-es2026-lib-"));
  mkdirSync(join(lib, "src"));
  writeFileSync(join(lib, "package.json"), JSON.stringify({
    name: "@edge/tally", version: "1.0.0", main: "src/index.ts", types: "src/index.d.ts",
    s2script: { kind: "library" },
  }));
  writeFileSync(join(lib, "tsconfig.json"), JSON.stringify({ compilerOptions: sharedCompilerOptionsJson }));
  writeFileSync(join(lib, "src", "index.ts"),
    "export function sum(xs: number[]): number { return Math.sumPrecise(xs); }\n");
  writeFileSync(join(lib, "src", "index.d.ts"), "export declare function sum(xs: number[]): number;\n");
  assert.equal(stderrOf(`buildLibrary(${JSON.stringify(lib)})`), "");
});

test("a project with no tsconfig.json gets the same strict bundle", async () => {
  const dir = mkdtempSync(join(tmpdir(), "s2-es2026-bare-"));
  cpSync(example, dir, { recursive: true, filter: (src) => !/(tsconfig\.json|dist)$/.test(src) });
  const js = openZip(await buildPlugin(dir, packagesDir)).readAsText("plugin.js");
  assert.ok(js.startsWith('"use strict";'));
});

/** A plugin that imports `#lib/tally`, which only its tsconfig `paths` can resolve, typed for
 *  the gate by a hand-written `declare module`. `tsconfig` is the project's tsconfig.json. */
function pathsProject(tsconfig, extraFiles = {}) {
  const dir = mkdtempSync(join(tmpdir(), "s2-es2026-paths-"));
  mkdirSync(join(dir, "src"));
  mkdirSync(join(dir, "vendor", "lib"), { recursive: true });
  const files = {
    "package.json": JSON.stringify({ name: "@example/paths", version: "0.1.0", main: "src/plugin.ts" }),
    "tsconfig.json": tsconfig,
    "vendor/lib/tally.js": "export function tally(xs) { return Math.sumPrecise(xs); }\n",
    "src/lib.d.ts": 'declare module "#lib/tally" { export function tally(xs: number[]): number; }\n',
    "src/plugin.ts":
      'import { tally } from "#lib/tally";\n' +
      "export function OnPluginStart(): void { console.log(`[paths] ${tally([0.1, 0.2, 0.3])}`); }\n",
    ...extraFiles,
  };
  for (const [rel, body] of Object.entries(files)) writeFileSync(join(dir, rel), body);
  return dir;
}

test("an import that resolves through the project's tsconfig paths still bundles", async () => {
  // Written the way an editor config is: comments, a trailing comma, and the ES2026 target that
  // esbuild must not see.
  const dir = pathsProject(`{
    // editor config
    "compilerOptions": {
      "target": "ES2026",
      "useDefineForClassFields": false,
      "paths": { "#lib/*": ["./vendor/lib/*"], },
    },
  }`);
  assert.deepEqual(pluginEsbuildOptions(dir).tsconfigRaw.compilerOptions, {
    strict: true,
    paths: { "#lib/*": [join(dir, "vendor", "lib", "*")] },
  });
  const js = openZip(await buildPlugin(dir, packagesDir)).readAsText("plugin.js");
  assert.match(js, /function tally\(/, "the paths target must be bundled in");
  assert.equal(stderrOf(`buildPlugin(${JSON.stringify(dir)}, ${JSON.stringify(packagesDir)})`), "");
});

test("paths and baseUrl are followed through extends, the nearest definition winning", async () => {
  const dir = pathsProject(
    JSON.stringify({ extends: "./tsconfig.base.json", compilerOptions: { target: "ES2026" } }),
    {
      "tsconfig.base.json": JSON.stringify({
        extends: "./tsconfig.root.json",
        compilerOptions: { baseUrl: "./vendor", paths: { "#lib/*": ["lib/*"] } },
      }),
      // Overridden by the config that extends it.
      "tsconfig.root.json": JSON.stringify({ compilerOptions: { paths: { "#lib/*": ["./nowhere/*"] } } }),
    },
  );
  assert.deepEqual(pluginEsbuildOptions(dir).tsconfigRaw.compilerOptions, {
    strict: true,
    baseUrl: join(dir, "vendor"),
    paths: { "#lib/*": [join(dir, "vendor", "lib", "*")] },
  });
  const js = openZip(await buildPlugin(dir, packagesDir)).readAsText("plugin.js");
  assert.match(js, /function tally\(/);
});

test("${configDir} in an inherited config means the project's directory, not the base's", async () => {
  const shared = mkdtempSync(join(tmpdir(), "s2-es2026-shared-"));
  writeFileSync(join(shared, "tsconfig.base.json"), JSON.stringify({
    compilerOptions: { paths: { "#lib/*": ["${configDir}/vendor/lib/*"] } },
  }));
  const dir = pathsProject(JSON.stringify({ extends: join(shared, "tsconfig.base.json") }));
  assert.deepEqual(pluginEsbuildOptions(dir).tsconfigRaw.compilerOptions.paths, {
    "#lib/*": [join(dir, "vendor", "lib", "*")],
  });
  const js = openZip(await buildPlugin(dir, packagesDir)).readAsText("plugin.js");
  assert.match(js, /function tally\(/);
});
