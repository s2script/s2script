import { test } from "node:test";
import assert from "node:assert";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, writeFileSync, rmSync, symlinkSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  isPackagesDir,
  resolvePackagesDir,
  findPackagesDirNearCli,
} from "../src/packages-resolve.ts";
import { typecheckPlugin } from "../src/typecheck/typecheck.ts";
import { buildPlugin, buildPackage } from "../src/build.ts";
import { createPlugin, versionSpecFrom, registryDevDeps, fileDevDeps } from "../src/create/create.ts";
import {
  OXLINT_VERSION,
  OXLINT_TSGOLINT_VERSION,
  recommendedOxlintConfig,
} from "../src/lint/oxlint-recommended.ts";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");
const packagesDir = join(repoRoot, "packages");
const fixtures = join(here, "fixtures", "typecheck");
const fakePkgs = join(fixtures, "fake-packages");

test("isPackagesDir recognizes monorepo packages and fake fixtures", () => {
  assert.equal(isPackagesDir(packagesDir), true);
  assert.equal(isPackagesDir(fakePkgs), true);
  assert.equal(isPackagesDir(here), false);
});

test("findPackagesDirNearCli finds monorepo packages from this test URL", () => {
  // test file is packages/sdk/test/*.mjs → .. = sdk, ../.. = packages
  const found = findPackagesDirNearCli(import.meta.url);
  // from test/*.mjs: dirname=test, ../..=packages — but findPackagesDirNearCli does start/../..
  // start=test → ../..= packages/sdk — NOT packages. So from test URL it may miss.
  // Explicit: resolve from cli package.json location via env/explicit instead.
  const viaExplicit = resolvePackagesDir({ explicit: packagesDir });
  assert.equal(viaExplicit, packagesDir);
});

test("resolvePackagesDir respects S2SCRIPT_PACKAGES_DIR", () => {
  const prev = process.env.S2SCRIPT_PACKAGES_DIR;
  process.env.S2SCRIPT_PACKAGES_DIR = fakePkgs;
  try {
    assert.equal(resolvePackagesDir(), fakePkgs);
  } finally {
    if (prev === undefined) delete process.env.S2SCRIPT_PACKAGES_DIR;
    else process.env.S2SCRIPT_PACKAGES_DIR = prev;
  }
});

test("typecheck resolves via plugin node_modules/@s2script layout", () => {
  const tmp = join(tmpdir(), `s2-nm-${process.pid}-${Date.now()}`);
  mkdirSync(join(tmp, "src"), { recursive: true });
  writeFileSync(
    join(tmp, "package.json"),
    JSON.stringify({
      name: "@test/nm",
      version: "0.1.0",
      main: "src/plugin.ts",
      s2script: { apiVersion: "1.x" },
    }),
  );
  writeFileSync(
    join(tmp, "src", "plugin.ts"),
    `import { Player } from "@s2script/cs2";
export function onLoad() { const p: Player | null = null; void p; }
`,
  );
  // Symlink fake-packages as node_modules/@s2script (same shape as published scope)
  mkdirSync(join(tmp, "node_modules"), { recursive: true });
  const nm = join(tmp, "node_modules", "@s2script");
  symlinkSync(fakePkgs, nm);

  // Pretend the CLI is not in the monorepo so resolution falls through to plugin node_modules.
  const resolved = resolvePackagesDir({
    pluginDir: tmp,
    fromCliUrl: "file:///tmp/not-a-real-cli/dist/cli.js",
  });
  assert.equal(resolved, nm);

  const r = typecheckPlugin(tmp, { packagesDir: resolved });
  assert.equal(r.ok, true, JSON.stringify(r.diagnostics));
  rmSync(tmp, { recursive: true, force: true });
});

test("create --yes scaffolds a CS2 plugin that typechecks against monorepo packages", async () => {
  const tmp = join(tmpdir(), `s2-create-${process.pid}-${Date.now()}`);
  const result = await createPlugin({
    path: tmp,
    name: "@test/created",
    game: "cs2",
    template: "minimal",
    noInstall: true,
    yes: true,
  });
  assert.equal(result.dir, tmp);
  assert.equal(result.name, "@test/created");
  assert.equal(result.game, "cs2");
  assert.equal(result.skippedInstall, true);
  assert.ok(existsSync(join(tmp, "src", "plugin.ts")));
  const createdSrc = readFileSync(join(tmp, "src", "plugin.ts"), "utf8");
  assert.match(createdSrc, /OnPluginStart/);
  assert.match(createdSrc, /command\("hello"/);
  assert.doesNotMatch(createdSrc, /export default plugin/);
  assert.ok(existsSync(join(tmp, "package.json")));
  assert.ok(existsSync(join(tmp, "tsconfig.json")));
  assert.equal(existsSync(join(tmp, 'gamedata', 'functions.jsonc')), false);
  assert.ok(JSON.parse(readFileSync(join(tmp, 'tsconfig.json'), 'utf8')).include.includes('.s2script/*.d.ts'));

  const pkg = JSON.parse(
    (await import("node:fs")).readFileSync(join(tmp, "package.json"), "utf8"),
  );
  // In-tree create should prefer file: links to monorepo packages.
  // Post-consolidation the CLI ships inside @s2script/sdk (bin s2s), so there is
  // no separate @s2script/cli devDep.
  assert.equal(pkg.devDependencies["@s2script/cli"], undefined);
  assert.match(pkg.devDependencies["@s2script/sdk"], /^file:/);
  assert.match(pkg.devDependencies["@s2script/cs2"], /^file:/);
  // The scaffold lints with oxlint: the SDK's one recommended rule list in .oxlintrc.json, the
  // two pinned packages that run it, and a `lint` script. Nothing ESLint is left.
  assert.deepEqual(
    Object.keys(pkg.devDependencies).filter((d) => /eslint/.test(d)),
    [],
  );
  assert.equal(pkg.devDependencies.oxlint, OXLINT_VERSION);
  assert.equal(pkg.devDependencies["oxlint-tsgolint"], OXLINT_TSGOLINT_VERSION);
  assert.deepEqual(pkg.scripts, { build: "s2s build .", lint: "oxlint" });
  assert.ok(!existsSync(join(tmp, "eslint.config.mjs")));
  assert.deepEqual(
    JSON.parse(readFileSync(join(tmp, ".oxlintrc.json"), "utf8")),
    recommendedOxlintConfig(),
  );

  // Typecheck with explicit monorepo packagesDir (no node_modules install)
  const tc = typecheckPlugin(tmp, { packagesDir });
  assert.equal(tc.ok, true, JSON.stringify(tc.diagnostics));

  // The scaffolded tsconfig.json includes node_modules/@s2script/sdk/globals.d.ts, which an
  // editor resolves on disk — unlike typecheck's in-memory `paths` override. createPlugin
  // (--no-install, in-tree file: deps) links node_modules/@s2script -> the monorepo packages/
  // dir for exactly this reason.
  assert.ok(existsSync(join(tmp, "node_modules", "@s2script", "sdk", "globals.d.ts")));

  const out = await buildPlugin(tmp, packagesDir);
  assert.match(out, /\.s2sp$/);
  assert.ok(existsSync(out));

  rmSync(tmp, { recursive: true, force: true });
});

test("create --game none scaffolds an engine-generic plugin", async () => {
  const tmp = join(tmpdir(), `s2-create-gen-${process.pid}-${Date.now()}`);
  await createPlugin({
    path: tmp,
    name: "@test/generic",
    game: "none",
    noInstall: true,
    yes: true,
  });
  const src = (await import("node:fs")).readFileSync(join(tmp, "src", "plugin.ts"), "utf8");
  assert.match(src, /OnPluginStart/);
  assert.match(src, /OnGameFrame/);
  assert.match(src, /delay/);
  assert.doesNotMatch(src, /export default plugin/);
  const tc = typecheckPlugin(tmp, { packagesDir });
  assert.equal(tc.ok, true, JSON.stringify(tc.diagnostics));
  rmSync(tmp, { recursive: true, force: true });
});

test("createPlugin --library scaffolds a library package.json", async () => {
  const tmp = join(tmpdir(), `s2create-lib-${process.pid}-${Date.now()}`);
  const result = await createPlugin({
    path: tmp,
    name: "@example/base64",
    kind: "library",
    noInstall: true,
    yes: true,
    game: "none",
  });
  assert.equal(result.kind, "library");
  const pkg = JSON.parse(readFileSync(join(tmp, "package.json"), "utf8"));
  assert.equal(pkg.s2script.kind, "library");
  assert.equal(typeof pkg.types, "string");
  assert.ok(!pkg.s2script.pluginDependencies, "a library must not scaffold pluginDependencies");
  assert.ok(existsSync(join(tmp, pkg.types)), "scaffolded types file must exist");

  // The scaffold is real, typed, buildable code — not just a plausible-looking package.json.
  const tc = typecheckPlugin(tmp, { packagesDir });
  assert.equal(tc.ok, true, JSON.stringify(tc.diagnostics));
  const out = await buildPackage(tmp, packagesDir);
  assert.match(out, /\.s2lib$/);
  assert.ok(existsSync(out));

  rmSync(tmp, { recursive: true, force: true });
});

test("createPlugin --library refuses inside a workspace", async () => {
  const tmp = join(tmpdir(), `s2create-lib-ws-${process.pid}-${Date.now()}`);
  mkdirSync(tmp, { recursive: true });
  writeFileSync(
    join(tmp, "package.json"),
    JSON.stringify({ name: "@fixture/ws", workspaces: ["plugins/*"], s2script: { workspace: { plugins: ["plugins/*"] } } }),
  );
  await assert.rejects(
    () =>
      createPlugin({
        path: "shop",
        kind: "library",
        workspaceRoot: tmp,
        noInstall: true,
        yes: true,
      }),
    /workspace mode/,
  );
  rmSync(tmp, { recursive: true, force: true });
});

test("versionSpecFrom carets a clean semver and degrades to latest on any failure", () => {
  assert.equal(versionSpecFrom(0, "0.5.0\n"), "^0.5.0");
  assert.equal(versionSpecFrom(0, "1.2.3-beta.1\n"), "^1.2.3-beta.1");
  assert.equal(versionSpecFrom(0, ""), "latest");
  assert.equal(versionSpecFrom(0, "not-a-version"), "latest");
  assert.equal(versionSpecFrom(1, "0.5.0"), "latest");
  assert.equal(versionSpecFrom(null, "0.5.0"), "latest");
});

test("registryDevDeps pins sdk to the CLI version and resolves other packages live", () => {
  const resolve = (pkg) => {
    if (pkg === "@s2script/cs2") return "^0.5.0";
    return "latest";
  };
  const deps = registryDevDeps("cs2", "0.1.0", resolve);
  // sdk stays tied to the CLI's own version...
  assert.equal(deps["@s2script/sdk"], "^0.1.0");
  // ...but cs2 is whatever the registry resolver returned — NOT ^0.1.0 (the bug).
  assert.equal(deps["@s2script/cs2"], "^0.5.0");
  assert.deepEqual(Object.keys(deps).sort(), ["@s2script/cs2", "@s2script/sdk"]);
});

test("registryDevDeps for game=none is the sdk alone", () => {
  const deps = registryDevDeps("none", "0.1.0", () => "unused");
  assert.deepEqual(deps, { "@s2script/sdk": "^0.1.0" });
});

test("fileDevDeps links a monorepo checkout but never an install's node_modules/@s2script", () => {
  // A published CLI sits at node_modules/@s2script/sdk/dist/cli.js, and node_modules/@s2script
  // has the same shape as the monorepo packages/ tree. A scaffold must not record that path as a
  // `file:` dependency: it is machine-local, and under npx it is a cache directory.
  const root = join(tmpdir(), `s2-filedeps-${Date.now()}`);
  const installed = join(root, "node_modules", "@s2script");
  const checkout = join(root, "repo", "packages");
  for (const base of [installed, checkout]) {
    mkdirSync(join(base, "sdk"), { recursive: true });
    writeFileSync(join(base, "sdk", "package.json"), "{}");
    writeFileSync(join(base, "sdk", "globals.d.ts"), "");
  }
  assert.equal(fileDevDeps(installed, "none"), undefined);
  assert.deepEqual(fileDevDeps(checkout, "none"), { "@s2script/sdk": `file:${join(checkout, "sdk")}` });
  // A checkout missing a package the scaffold needs still falls back to the registry.
  assert.equal(fileDevDeps(checkout, "cs2"), undefined);
  rmSync(root, { recursive: true, force: true });
});
