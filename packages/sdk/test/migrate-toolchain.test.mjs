import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  classifyEslintConfig,
  formatToolchainReport,
  legacyToolchainWarning,
  migrateToolchain,
  migrateTsconfigText,
} from "../src/migrate/toolchain.ts";
import { OXLINT_TSGOLINT_VERSION, OXLINT_VERSION, oxlintrcJson } from "../src/lint/oxlint-recommended.ts";

const here = dirname(fileURLToPath(import.meta.url));
const TS = "7.1.2";
const json = (v) => JSON.stringify(v, null, 2) + "\n";
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));

/** Exactly what `s2s create` wrote before the oxlint move (create.ts's `eslintConfig()`). */
const OLD_ESLINT_SCAFFOLD = `import s2script from "@s2script/eslint-plugin";

// The SAME pinned rules \`s2s build\` enforces — the editor's ESLint extension picks this up,
// so a violation is a red squiggle before you ever build (green editor => green build).
export default s2script.configs.recommended({ tsconfigRootDir: import.meta.dirname });
`;

/** What `sharedCompilerOptionsJson` was before ES2026. */
const OLD_COMPILER_OPTIONS = {
  strict: true,
  noEmit: true,
  moduleResolution: "bundler",
  module: "ESNext",
  target: "ES2024",
  lib: ["ES2024"],
  types: [],
  skipLibCheck: true,
  allowImportingTsExtensions: true,
};

const PLUGIN_SRC = 'export function OnPluginStart(): void {}\n';

function write(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
}

function tmp(files) {
  const dir = mkdtempSync(join(tmpdir(), "s2-toolchain-"));
  write(dir, files);
  return dir;
}

/** Every file under `dir`, as { relative path: content } — to prove a run wrote nothing. */
function snapshot(dir, rel = "") {
  const out = {};
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const p = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, snapshot(dir, p));
    else out[p] = readFileSync(join(dir, p), "utf8");
  }
  return out;
}

/** The standalone plugin `s2s create` produced on SDK 0.27. */
function oldStandalone() {
  return tmp({
    "package.json": json({
      name: "@plugin/demo",
      version: "0.1.0",
      private: true,
      main: "src/plugin.ts",
      scripts: { build: "s2s build ." },
      devDependencies: {
        "@s2script/sdk": "^0.27.1",
        "@s2script/cs2": "^0.19.2",
        "@s2script/eslint-plugin": "^0.2.1",
        eslint: "^10.7.0",
      },
    }),
    "eslint.config.mjs": OLD_ESLINT_SCAFFOLD,
    "tsconfig.json": json({
      compilerOptions: OLD_COMPILER_OPTIONS,
      include: ["src", ".s2script/*.d.ts", "node_modules/@s2script/sdk/globals.d.ts"],
    }),
    "src/plugin.ts": PLUGIN_SRC,
  });
}

/** The s2s-jb shape: a bundle workspace whose root ESLint config is the scaffold plus an ignore
 *  list, a hand-formatted tsconfig.base.json, members that extend it, and a build tsconfig. */
function oldWorkspace() {
  return tmp({
    "package.json": json({
      name: "@demo/jailbreak",
      version: "1.1.0",
      workspaces: ["plugins/*", "packages/*"],
      s2script: { kind: "bundle", workspace: { plugins: ["plugins/*"] } },
      scripts: { build: "s2s build" },
      devDependencies: {
        "@changesets/cli": "^2.29.5",
        "@s2script/cs2": "^0.19.2",
        "@s2script/eslint-plugin": "^0.2.1",
        "@s2script/sdk": "^0.27.1",
        eslint: "^10.7.0",
      },
    }),
    "eslint.config.mjs": `import s2script from "@s2script/eslint-plugin";

// Unit tests run on Node, outside the plugin runtime, so they are not linted as plugin code.
export default [
  { ignores: ["**/test/**", "**/types/**", "**/dist/**"] },
  ...s2script.configs.recommended({ tsconfigRootDir: import.meta.dirname }),
];
`,
    "tsconfig.base.json": `{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "moduleResolution": "bundler",
    "module": "ESNext",
    "target": "ES2024",
    "lib": ["ES2024"],
    "types": [],
    "skipLibCheck": true,
    "allowImportingTsExtensions": true
  }
}
`,
    "plugins/core/package.json": json({ name: "@demo/jailbreak-core", version: "1.1.0", main: "src/plugin.ts" }),
    "plugins/core/tsconfig.json": `{
  "extends": "../../tsconfig.base.json",
  "include": ["src", "api.d.ts", ".s2script/*.d.ts", "../../node_modules/@s2script/sdk/globals.d.ts"]
}
`,
    "plugins/core/src/plugin.ts": PLUGIN_SRC,
    "packages/shared/package.json": json({
      name: "@demo/jailbreak-shared",
      version: "1.0.0",
      devDependencies: { typescript: "^5.6.0" },
    }),
    "packages/shared/tsconfig.json": json({ extends: "../../tsconfig.base.json", include: ["src"] }),
    "packages/shared/tsconfig.build.json": json({
      extends: "./tsconfig.json",
      compilerOptions: { noEmit: false, declaration: true, outDir: "types" },
    }),
    "packages/shared/src/index.ts": "export const x = 1;\n",
    // Never entered: a dependency's own tsconfig is not this project's to rewrite.
    "node_modules/dep/tsconfig.json": json({ compilerOptions: { baseUrl: ".", target: "ES2024" } }),
  });
}

/** A project whose author took the configs over: their own ESLint rules, their own target, a
 *  commented tsconfig with baseUrl + bare paths, a lint script and a pinned TypeScript 5. */
function customised() {
  return tmp({
    "package.json": json({
      name: "@plugin/custom",
      version: "2.0.0",
      main: "src/plugin.ts",
      scripts: { build: "s2s build .", lint: "eslint ." },
      devDependencies: {
        "@s2script/sdk": "^0.39.0",
        "@s2script/eslint-plugin": "^0.2.1",
        eslint: "^10.7.0",
        typescript: "5.9.3",
      },
    }),
    "eslint.config.js": `import s2script from "@s2script/eslint-plugin";
export default [
  ...s2script.configs.recommended({ tsconfigRootDir: import.meta.dirname }),
  { rules: { "no-console": "error" } },
];
`,
    "tsconfig.json": `{
  // my own settings
  "compilerOptions": {
    "strict": true,
    "target": "ES2022", // on purpose
    "lib": ["ES2024", "DOM"],
    "baseUrl": "./src",
    "paths": {
      "@lib/*": ["lib/*"], /* bare */
      "@gen/*": ["../.s2script/*", "./gen/*"]
    }
  },
  "include": ["src"]
}
`,
    "src/plugin.ts": PLUGIN_SRC,
  });
}

test("classifyEslintConfig: the scaffold, the scaffold with an ignore list, and anything else", () => {
  assert.deepEqual(classifyEslintConfig(OLD_ESLINT_SCAFFOLD), { kind: "scaffold", ignores: [] });
  // Comments and whitespace are not a modification.
  assert.equal(
    classifyEslintConfig(
      'import s2script from "@s2script/eslint-plugin"\n\nexport default s2script.configs.recommended({\n  tsconfigRootDir: import.meta.dirname,\n})\n',
    ).kind,
    "scaffold",
  );
  assert.deepEqual(
    classifyEslintConfig(
      'import s2script from "@s2script/eslint-plugin";\nexport default [\n  { ignores: ["**/test/**", "gen/"] },\n  ...s2script.configs.recommended({ tsconfigRootDir: import.meta.dirname }),\n];\n',
    ),
    { kind: "scaffold", ignores: ["**/test/**", "gen/"] },
  );
  for (const custom of [
    OLD_ESLINT_SCAFFOLD.replace("import.meta.dirname", '"/elsewhere"'),
    OLD_ESLINT_SCAFFOLD + 'console.log("loaded");\n',
    'import s2script from "@s2script/eslint-plugin";\nexport default [...s2script.configs.recommended({ tsconfigRootDir: import.meta.dirname }), { rules: {} }];\n',
    'import js from "@eslint/js";\nexport default [js.configs.recommended];\n',
    "",
  ]) {
    assert.deepEqual(classifyEslintConfig(custom), { kind: "custom" });
  }
});

test("old standalone scaffold: becomes exactly what s2s create writes today", () => {
  const dir = oldStandalone();
  try {
    const report = migrateToolchain(dir, { typescriptVersion: TS });
    assert.equal(report.kind, "standalone");
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(
      report.changes.map((c) => `${c.action} ${c.file}`),
      ["delete eslint.config.mjs", "create .oxlintrc.json", "edit package.json", "edit tsconfig.json"],
    );

    assert.equal(existsSync(join(dir, "eslint.config.mjs")), false);
    assert.equal(readFileSync(join(dir, ".oxlintrc.json"), "utf8"), oxlintrcJson());
    assert.deepEqual(readJson(join(dir, "package.json")), {
      name: "@plugin/demo",
      version: "0.1.0",
      private: true,
      main: "src/plugin.ts",
      scripts: { build: "s2s build .", lint: "oxlint" },
      devDependencies: {
        "@s2script/sdk": "^0.27.1",
        "@s2script/cs2": "^0.19.2",
        oxlint: OXLINT_VERSION,
        "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION,
      },
    });
    const co = readJson(join(dir, "tsconfig.json")).compilerOptions;
    assert.equal(co.target, "ES2026");
    assert.deepEqual(co.lib, ["ES2026", "ESNext.Disposable"]);
    assert.deepEqual({ ...co, target: "ES2024", lib: ["ES2024"] }, OLD_COMPILER_OPTIONS);
    // Source files are never touched.
    assert.equal(readFileSync(join(dir, "src/plugin.ts"), "utf8"), PLUGIN_SRC);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("idempotent: a second run changes nothing and says so", () => {
  for (const make of [oldStandalone, oldWorkspace, customised]) {
    const dir = make();
    try {
      migrateToolchain(dir, { typescriptVersion: TS });
      const after = snapshot(dir);
      const again = migrateToolchain(dir, { typescriptVersion: TS });
      assert.deepEqual(again.changes, [], make.name);
      assert.deepEqual(snapshot(dir), after, make.name);
      if (make !== customised) assert.match(formatToolchainReport(again), /Nothing to change/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("--dry-run reports the same changes and writes nothing", () => {
  for (const make of [oldStandalone, oldWorkspace, customised]) {
    const dir = make();
    const twin = make();
    try {
      const before = snapshot(dir);
      const dry = migrateToolchain(dir, { dryRun: true, typescriptVersion: TS });
      assert.deepEqual(snapshot(dir), before, make.name);
      assert.ok(dry.changes.length > 0);
      const real = migrateToolchain(twin, { typescriptVersion: TS });
      assert.deepEqual(dry.changes, real.changes, make.name);
      assert.match(formatToolchainReport(dry), /dry run, nothing written/);
      assert.match(formatToolchainReport(dry), /would be made/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(twin, { recursive: true, force: true });
    }
  }
});

test("old workspace (s2s-jb shape): one root config, members and formatting preserved", () => {
  const dir = oldWorkspace();
  try {
    const report = migrateToolchain(join(dir, "plugins", "core"), { typescriptVersion: TS });
    // Naming a member migrates the workspace it belongs to.
    assert.equal(report.kind, "workspace");
    assert.equal(report.root, dir);
    assert.deepEqual(report.warnings, []);
    assert.deepEqual(
      report.changes.map((c) => `${c.action} ${c.file}`),
      [
        "delete eslint.config.mjs",
        "create .oxlintrc.json",
        "edit package.json",
        "edit packages/shared/package.json",
        "edit tsconfig.base.json",
      ],
    );

    // The ignore list carries over, minus what the recommended config already ignores.
    assert.equal(
      readFileSync(join(dir, ".oxlintrc.json"), "utf8"),
      oxlintrcJson({ ignorePatterns: ["**/test/**", "**/types/**"] }),
    );
    const root = readJson(join(dir, "package.json"));
    assert.deepEqual(root.devDependencies, {
      "@changesets/cli": "^2.29.5",
      "@s2script/cs2": "^0.19.2",
      "@s2script/sdk": "^0.27.1",
      oxlint: OXLINT_VERSION,
      "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION,
    });
    assert.deepEqual(root.scripts, { build: "s2s build", lint: "oxlint" });
    assert.deepEqual(root.s2script, { kind: "bundle", workspace: { plugins: ["plugins/*"] } });
    // A member gets no oxlint of its own; its TypeScript 5 range moves and keeps its caret.
    assert.deepEqual(readJson(join(dir, "packages/shared/package.json")).devDependencies, { typescript: `^${TS}` });
    assert.equal(existsSync(join(dir, "plugins/core/.oxlintrc.json")), false);

    // The hand-formatted base keeps its layout: only the two values differ.
    assert.equal(
      readFileSync(join(dir, "tsconfig.base.json"), "utf8"),
      `{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "moduleResolution": "bundler",
    "module": "ESNext",
    "target": "ES2026",
    "lib": ["ES2026", "ESNext.Disposable"],
    "types": [],
    "skipLibCheck": true,
    "allowImportingTsExtensions": true
  }
}
`,
    );
    // Members only extend the base: untouched, byte for byte. node_modules is never entered.
    assert.match(readFileSync(join(dir, "plugins/core/tsconfig.json"), "utf8"), /"include": \["src", "api\.d\.ts"/);
    assert.deepEqual(readJson(join(dir, "node_modules/dep/tsconfig.json")).compilerOptions, {
      baseUrl: ".",
      target: "ES2024",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hand-customised config: the author's choices stay, with a warning where that matters", () => {
  const dir = customised();
  try {
    const eslintBefore = readFileSync(join(dir, "eslint.config.js"), "utf8");
    const report = migrateToolchain(dir, { typescriptVersion: TS });

    // The ESLint config is theirs: kept, with the dependencies it needs, and a warning.
    assert.equal(readFileSync(join(dir, "eslint.config.js"), "utf8"), eslintBefore);
    assert.equal(report.warnings.length, 2);
    assert.match(report.warnings[0], /^eslint\.config\.js is not the s2script scaffold/);
    assert.match(report.warnings[0], /s2s build no longer reads the file/);
    assert.match(report.warnings[0], /current typescript version/);
    assert.match(report.warnings[1], /^tsconfig\.json: an import that resolved a bare specifier through baseUrl/);

    const pkg = readJson(join(dir, "package.json"));
    assert.deepEqual(pkg.devDependencies, {
      "@s2script/sdk": "^0.39.0",
      "@s2script/eslint-plugin": "^0.2.1",
      eslint: "^10.7.0",
      // typescript-eslint cannot run on TypeScript 7: while ESLint stays, so does its TypeScript.
      typescript: "5.9.3",
      oxlint: OXLINT_VERSION,
      "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION,
    });
    // An existing lint script is never replaced.
    assert.equal(pkg.scripts.lint, "eslint .");
    assert.equal(readFileSync(join(dir, ".oxlintrc.json"), "utf8"), oxlintrcJson());

    // baseUrl goes and paths become relative to the file; the author's own target and lib, and
    // every comment, stay exactly as written.
    assert.equal(
      readFileSync(join(dir, "tsconfig.json"), "utf8"),
      `{
  // my own settings
  "compilerOptions": {
    "strict": true,
    "target": "ES2022", // on purpose
    "lib": ["ES2024", "DOM"],
    "paths": {
      "@lib/*": ["./src/lib/*"], /* bare */
      "@gen/*": ["./.s2script/*", "./src/gen/*"]
    }
  },
  "include": ["src"]
}
`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("migrateTsconfigText: layouts, inherited baseUrl, and old scaffold values only", () => {
  // Multi-line lib (npm-formatted, as in s2s-ttt) stays multi-line; ES2020 was the first scaffold value.
  const multi = `{
  "compilerOptions": {
    "target": "ES2020",
    "lib": [
      "ES2020"
    ],
    "types": []
  }
}
`;
  assert.equal(
    migrateTsconfigText(multi, "/p", null).text,
    `{
  "compilerOptions": {
    "target": "ES2026",
    "lib": [
      "ES2026",
      "ESNext.Disposable"
    ],
    "types": []
  }
}
`,
  );
  // baseUrl as the last property: the comma before it goes with it.
  assert.equal(
    migrateTsconfigText('{\n  "compilerOptions": {\n    "strict": true,\n    "baseUrl": "."\n  }\n}\n', "/p", "/p").text,
    '{\n  "compilerOptions": {\n    "strict": true\n  }\n}\n',
  );
  // On one line.
  assert.equal(
    migrateTsconfigText('{ "compilerOptions": { "baseUrl": ".", "paths": { "~/*": ["src/*"] } } }', "/p", "/p").text,
    '{ "compilerOptions": { "paths": { "~/*": ["./src/*"] } } }',
  );
  // A child with bare paths under a PARENT's baseUrl resolves against that directory.
  assert.equal(
    migrateTsconfigText('{ "extends": "../base.json", "compilerOptions": { "paths": { "a": ["lib/a.ts"] } } }', "/p/app", "/p")
      .text,
    '{ "extends": "../base.json", "compilerOptions": { "paths": { "a": ["../lib/a.ts"] } } }',
  );
  // Already-relative paths and no baseUrl: without baseUrl a bare target only gains its "./".
  assert.equal(migrateTsconfigText('{ "compilerOptions": { "paths": { "a": ["./a.ts", "../b.ts"] } } }', "/p", null), null);
  assert.equal(
    migrateTsconfigText('{ "compilerOptions": { "paths": { "a": ["a.ts"] } } }', "/p", null).text,
    '{ "compilerOptions": { "paths": { "a": ["./a.ts"] } } }',
  );
  // Not old scaffold values: the author's, left alone.
  for (const own of [
    '{ "compilerOptions": { "target": "ES2022", "lib": ["ES2022"] } }',
    '{ "compilerOptions": { "target": "ESNext", "lib": ["ES2024", "DOM"] } }',
    '{ "compilerOptions": { "target": "ES2026", "lib": ["ES2026", "ESNext.Disposable"] } }',
    '{ "extends": "./tsconfig.json", "include": ["src"] }',
  ]) {
    assert.equal(migrateTsconfigText(own, "/p", null), null, own);
  }
  // Case-insensitive, like TypeScript.
  assert.equal(
    migrateTsconfigText('{ "compilerOptions": { "target": "es2024" } }', "/p", null).text,
    '{ "compilerOptions": { "target": "ES2026" } }',
  );
});

test("an existing oxlint config is never overwritten", () => {
  const dir = oldStandalone();
  try {
    writeFileSync(join(dir, ".oxlintrc.json"), '{ "rules": {} }\n');
    const report = migrateToolchain(dir, { typescriptVersion: TS });
    assert.equal(readFileSync(join(dir, ".oxlintrc.json"), "utf8"), '{ "rules": {} }\n');
    assert.equal(report.changes.some((c) => c.file === ".oxlintrc.json"), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a lint script that only ran ESLint moves with it; a compound one is reported", () => {
  const withLint = (lint) => {
    const dir = oldStandalone();
    const pkg = readJson(join(dir, "package.json"));
    pkg.scripts.lint = lint;
    writeFileSync(join(dir, "package.json"), json(pkg));
    return dir;
  };
  for (const lint of ["eslint", "eslint .", "eslint src test"]) {
    const dir = withLint(lint);
    try {
      const report = migrateToolchain(dir, { typescriptVersion: TS });
      assert.equal(readJson(join(dir, "package.json")).scripts.lint, "oxlint", lint);
      assert.deepEqual(report.warnings, []);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  // Flags and compound commands carry intent oxlint may not share: left as written, and reported.
  for (const lint of ["eslint . && prettier --check .", "eslint --fix .", "eslint --max-warnings 0"]) {
    const dir = withLint(lint);
    try {
      const report = migrateToolchain(dir, { typescriptVersion: TS });
      assert.equal(readJson(join(dir, "package.json")).scripts.lint, lint);
      assert.match(report.warnings[0], /^package\.json: the lint script .* still runs ESLint/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("pnpm workspace members are migrated too", () => {
  const dir = tmp({
    "package.json": json({ name: "ws", private: true, s2script: { workspace: { plugins: ["plugins/*"] } } }),
    "pnpm-workspace.yaml": "packages:\n  - plugins/*\n  - libs/*\n",
    "libs/util/package.json": json({ name: "util", devDependencies: { typescript: "5.9.3", eslint: "^10.7.0" } }),
  });
  try {
    migrateToolchain(dir, { typescriptVersion: TS });
    assert.deepEqual(readJson(join(dir, "libs/util/package.json")).devDependencies, { typescript: TS });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a comma before a bracket inside a string is content, not a trailing comma", () => {
  const text = '{ "compilerOptions": { "target": "ES2024", "outDir": "a,]b,}c", }, }';
  const edit = migrateTsconfigText(text, "/p", null);
  assert.equal(edit.text, '{ "compilerOptions": { "target": "ES2026", "outDir": "a,]b,}c", }, }');
});

test("typescript: only a devDependency below 7 moves", () => {
  for (const [spec, want] of [
    ["5.9.3", TS],
    ["^5.6", `^${TS}`],
    ["~6.0.2", `~${TS}`],
    ["7.1.2", "7.1.2"],
    ["^7.0.0", "^7.0.0"],
    ["latest", "latest"],
    ["npm:typescript@5.9.3", "npm:typescript@5.9.3"],
  ]) {
    const dir = tmp({ "package.json": json({ name: "x", devDependencies: { typescript: spec } }) });
    try {
      migrateToolchain(dir, { typescriptVersion: TS });
      assert.equal(readJson(join(dir, "package.json")).devDependencies.typescript, want, spec);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("the default TypeScript version is the SDK's own dependency", () => {
  const dir = tmp({ "package.json": json({ name: "x", devDependencies: { typescript: "5.9.3" } }) });
  try {
    migrateToolchain(dir);
    const sdk = readJson(join(here, "..", "package.json"));
    assert.equal(readJson(join(dir, "package.json")).devDependencies.typescript, sdk.dependencies.typescript);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("no package.json: refuses", () => {
  const dir = tmp({});
  try {
    assert.throws(() => migrateToolchain(dir), /no package\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a kept ESLint config is finished by deleting it and running again", () => {
  const dir = customised();
  try {
    migrateToolchain(dir, { typescriptVersion: TS });
    rmSync(join(dir, "eslint.config.js"));
    const report = migrateToolchain(dir, { typescriptVersion: TS });
    assert.deepEqual(report.changes.map((c) => `${c.action} ${c.file}`), ["edit package.json"]);
    assert.deepEqual(readJson(join(dir, "package.json")).devDependencies, {
      "@s2script/sdk": "^0.39.0",
      typescript: TS,
      oxlint: OXLINT_VERSION,
      "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION,
    });
    assert.equal(readJson(join(dir, "package.json")).scripts.lint, "oxlint");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a kept ESLint config keeps the whole old TypeScript setup consistent", () => {
  // The scaffold tsconfig (ES2024) under a hand-written ESLint config: TypeScript stays on 5.9,
  // which rejects ES2026, so target and lib must stay too or tsc and ESLint both stop working.
  const dir = oldStandalone();
  try {
    writeFileSync(join(dir, "eslint.config.mjs"), 'import js from "@eslint/js";\nexport default [js.configs.recommended];\n');
    const pkg = readJson(join(dir, "package.json"));
    pkg.devDependencies.typescript = "5.9.3";
    writeFileSync(join(dir, "package.json"), json(pkg));
    const tsconfigBefore = readFileSync(join(dir, "tsconfig.json"), "utf8");

    const report = migrateToolchain(dir, { typescriptVersion: TS });
    assert.equal(readFileSync(join(dir, "tsconfig.json"), "utf8"), tsconfigBefore);
    assert.equal(readJson(join(dir, "package.json")).devDependencies.typescript, "5.9.3");
    assert.match(report.warnings[0], /every tsconfig's target and lib \(ES2026 needs TypeScript 7\)/);
    // Nothing left that the command would change, so the build stays quiet and a re-run is a no-op.
    assert.equal(legacyToolchainWarning([dir]), null);
    assert.deepEqual(migrateToolchain(dir, { typescriptVersion: TS }).changes, []);

    // Deleting the config finishes it: TypeScript and the tsconfig move together.
    rmSync(join(dir, "eslint.config.mjs"));
    migrateToolchain(dir, { typescriptVersion: TS });
    assert.equal(readJson(join(dir, "package.json")).devDependencies.typescript, TS);
    const co = readJson(join(dir, "tsconfig.json")).compilerOptions;
    assert.equal(co.target, "ES2026");
    assert.deepEqual(co.lib, ["ES2026", "ESNext.Disposable"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an oxlint config under any name oxlint reads is left as the only one", () => {
  for (const name of [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"]) {
    const dir = oldStandalone();
    try {
      writeFileSync(join(dir, name), "{}\n");
      const report = migrateToolchain(dir, { typescriptVersion: TS });
      assert.equal(readFileSync(join(dir, name), "utf8"), "{}\n", name);
      if (name !== ".oxlintrc.json") assert.equal(existsSync(join(dir, ".oxlintrc.json")), false, name);
      assert.equal(report.changes.some((c) => c.action === "create"), false, name);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("a child's baseUrl over INHERITED paths: the paths keep resolving to the same files", () => {
  // base.json declares the paths; only app/tsconfig.json sets baseUrl, so "lib/*" meant
  // app/src/lib/*. Dropping baseUrl alone would silently repoint it at <root>/lib/*.
  const dir = tmp({
    "package.json": json({ name: "x" }),
    "base.json": json({ compilerOptions: { strict: true, paths: { "@lib/*": ["lib/*"], "@up": ["../shared/up.ts"] } } }),
    "app/tsconfig.json": `{
  "extends": "../base.json",
  "compilerOptions": {
    "baseUrl": "./src",
    "noEmit": true
  }
}
`,
  });
  try {
    const report = migrateToolchain(dir, { typescriptVersion: TS });
    assert.equal(
      readFileSync(join(dir, "app/tsconfig.json"), "utf8"),
      `{
  "extends": "../base.json",
  "compilerOptions": {
    "paths": {
      "@lib/*": [
        "./src/lib/*"
      ],
      "@up": [
        "./shared/up.ts"
      ]
    },
    "noEmit": true
  }
}
`,
    );
    assert.match(report.changes.find((c) => c.file === "app/tsconfig.json").detail, /restated the inherited paths/);
    // The parent has no baseUrl in effect: its bare targets only gain the "./" TypeScript 7 wants.
    assert.deepEqual(readJson(join(dir, "base.json")).compilerOptions.paths, {
      "@lib/*": ["./lib/*"],
      "@up": ["../shared/up.ts"],
    });
    assert.deepEqual(migrateToolchain(dir, { typescriptVersion: TS }).changes.filter((c) => c.file.endsWith(".json") && c.file !== "package.json" && c.file !== ".oxlintrc.json"), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a baseUrl inherited from a config the command does not edit: paths are left meaning what they mean", () => {
  // The base lives in a dependency, so its baseUrl stays in effect and still anchors these paths.
  const child = `{
  "extends": "./node_modules/@acme/tsconfig/base.json",
  "compilerOptions": {
    "paths": { "@lib/*": ["lib/*"] }
  }
}
`;
  const dir = tmp({
    "package.json": json({ name: "x" }),
    "node_modules/@acme/tsconfig/base.json": json({ compilerOptions: { baseUrl: "../../.." } }),
    "tsconfig.json": child,
  });
  try {
    for (let run = 0; run < 2; run++) {
      const report = migrateToolchain(dir, { typescriptVersion: TS });
      assert.equal(readFileSync(join(dir, "tsconfig.json"), "utf8"), child, `run ${run}`);
      assert.match(report.warnings.join("\n"), /tsconfig\.json was left alone: it inherits baseUrl from node_modules\/@acme\/tsconfig\/base\.json/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("${configDir} path targets are already anchored and never rewritten", () => {
  assert.equal(
    migrateTsconfigText('{ "compilerOptions": { "baseUrl": "./src", "paths": { "a": ["${configDir}/a.ts", "b.ts"] } } }', "/p", "/p/src").text,
    '{ "compilerOptions": { "paths": { "a": ["${configDir}/a.ts", "./src/b.ts"] } } }',
  );
  // Restated from a parent under a child's baseUrl too.
  const edit = migrateTsconfigText('{ "extends": "../base.json", "compilerOptions": { "baseUrl": "./src" } }', "/p/app", "/p/app/src", {
    a: ["${configDir}/gen/a.ts", "lib/a.ts"],
  });
  assert.deepEqual(JSON.parse(edit.text).compilerOptions.paths, { a: ["${configDir}/gen/a.ts", "./src/lib/a.ts"] });
});

test("legacyToolchainWarning: names only what the command would change, null once it has run", () => {
  const dir = customised();
  const clean = oldStandalone();
  try {
    // The hand-written ESLint config is one the command leaves alone, so it is not reported.
    const line = legacyToolchainWarning([dir, dir]);
    assert.equal(line.split("\n").length, 1);
    assert.doesNotMatch(line, /eslint\.config/);
    assert.match(line, /^warning: .*tsconfig\.json \(sets baseUrl, which TypeScript 7 rejects\)/);
    assert.match(line, /Run "s2s migrate toolchain"/);
    assert.equal((line.match(/tsconfig\.json/g) ?? []).length, 1, "a repeated directory is reported once");

    assert.match(legacyToolchainWarning([clean]), /eslint\.config\.mjs \(no longer read by s2s build\)/);
    // After the command has run there is nothing left for it to do, so the build stops pointing at it.
    for (const d of [dir, clean]) {
      migrateToolchain(d, { typescriptVersion: TS });
      assert.equal(legacyToolchainWarning([d]), null);
      assert.deepEqual(migrateToolchain(d, { typescriptVersion: TS }).changes, []);
    }
    assert.equal(existsSync(join(dir, "eslint.config.js")), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(clean, { recursive: true, force: true });
  }
});

test("CLI: s2s migrate toolchain --dry-run prints each change; s2s build warns on stderr only", () => {
  const cli = join(here, "..", "src", "cli.ts");
  const run = (args, cwd) =>
    spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", cli, ...args], { cwd, encoding: "utf8" });
  const dir = oldStandalone();
  try {
    const dry = run(["migrate", "toolchain", dir, "--dry-run"], dir);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /delete eslint\.config\.mjs: unmodified s2script scaffold/);
    assert.match(dry.stdout, /create \.oxlintrc\.json: recommended oxlint config/);
    assert.match(dry.stdout, /edit {3}package\.json: removed devDependency eslint; removed devDependency @s2script\/eslint-plugin/);
    assert.match(dry.stdout, /edit {3}tsconfig\.json: target ES2024 -> ES2026; lib \["ES2024"\] -> \["ES2026","ESNext\.Disposable"\]/);
    assert.equal(existsSync(join(dir, "eslint.config.mjs")), true);

    assert.notEqual(run(["migrate", "toolchain", dir, "--bogus"], dir).status, 0);

    const build = run(["build", dir, "--packages-dir", join(here, "..", "..")], dir);
    assert.equal(build.status, 0, build.stderr);
    assert.match(build.stderr, /^warning: eslint\.config\.mjs \(no longer read by s2s build\)\. Run "s2s migrate toolchain"/m);
    assert.doesNotMatch(build.stdout, /warning/);
    assert.match(build.stdout.trim(), /\.s2sp$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
