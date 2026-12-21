/**
 * `s2s migrate toolchain` — move an existing project's own tooling files from the ESLint +
 * TypeScript 5 era to what `s2s create` scaffolds today (oxlint, TypeScript 7, ES2026).
 *
 * `s2s build` does not need any of this: it never read a project's tsconfig, and its safety rules
 * are gate checks inside the SDK. What goes stale is everything AROUND the build — the editor's
 * tsserver reading `tsconfig.json`, `npm run lint`, a project's own `tsc -p`. So this command
 * edits configuration only: `eslint.config.*`, `.oxlintrc.json`, `package.json`, `tsconfig*.json`.
 * It never opens a source file.
 *
 * Every step is a no-op when its target is already in the new shape, so the command can be run
 * again at any time, and each step is conservative on purpose: a value is rewritten only while it
 * still equals something an old scaffold wrote. Anything the author changed is theirs and is left
 * alone, with a warning when leaving it means something no longer works.
 */
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { stripJsonComments } from "../gamedata/jsonc.ts";
import { oxlintDevDeps, oxlintrcJson, RECOMMENDED_OXLINT_IGNORES } from "../lint/oxlint-recommended.ts";
import { sharedCompilerOptionsJson } from "../tsconfig-shared.ts";
import { expandDirGlob, findWorkspaceRoot, pnpmWorkspaceGlobs, workspaceGlobs } from "../workspace/workspace.ts";
import type { WorkspacePackageJson } from "../workspace/workspace.ts";

export interface ToolchainChange {
  /** Path relative to the migrated root, posix-separated. */
  file: string;
  action: "delete" | "create" | "edit";
  detail: string;
}

export interface ToolchainReport {
  /** The directory that was migrated: the one named, or the workspace root above it. */
  root: string;
  kind: "workspace" | "standalone";
  dryRun: boolean;
  changes: ToolchainChange[];
  warnings: string[];
}

export interface MigrateToolchainOptions {
  dryRun?: boolean;
  /** The TypeScript version to bump to. Defaults to the one this SDK depends on. */
  typescriptVersion?: string;
}

const ESLINT_CONFIG_NAMES = ["eslint.config.js", "eslint.config.mjs", "eslint.config.cjs", "eslint.config.ts"];
const ESLINT_DEPS = ["eslint", "@s2script/eslint-plugin"];
/** Every config file name oxlint 1.98.0 reads. It refuses to run when two of them sit side by
 *  side, so an existing one of ANY name means "leave the lint config alone". */
const OXLINT_CONFIG_NAMES = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"];
/** `target` / single-entry `lib` values that `s2s create` wrote before ES2026: ES2020 until
 *  August 2026, ES2024 after. Compared case-insensitively, as TypeScript does. */
const OLD_SCAFFOLD_ES = ["es2020", "es2024"];
/** Directories a config walk never enters. */
const SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".s2script"]);

// ---------------------------------------------------------------------------------------------
// ESLint config classification

const IMPORT_RE = String.raw`import s2script from "@s2script/eslint-plugin";?`;
const RECOMMENDED_RE = String.raw`s2script\.configs\.recommended\(\{ ?tsconfigRootDir: ?import\.meta\.dirname,? ?\}\)`;
/** The one `eslint.config.mjs` `s2s create` ever wrote (comments and whitespace aside). */
const SCAFFOLD_ESLINT = new RegExp(`^${IMPORT_RE} ?export default ${RECOMMENDED_RE};?$`);
/** The scaffold plus nothing but an ignore list — the recommended rules, unchanged, over fewer
 *  files. That carries over losslessly as `ignorePatterns`, so it is migrated rather than left. */
const SCAFFOLD_ESLINT_WITH_IGNORES = new RegExp(
  `^${IMPORT_RE} ?export default \\[ ?\\{ ?ignores: ?(\\[[^\\]]*\\]),? ?\\},? ?\\.\\.\\.${RECOMMENDED_RE},? ?\\];?$`,
);

/** The classification of an `eslint.config.*` the migration would DELETE, or null when it would
 *  leave the file alone. Shared with the `s2s build` hint so the two can never disagree. */
function eslintConfigToDelete(file: string): { kind: "scaffold"; ignores: string[] } | null {
  const cls = classifyEslintConfig(readFileSync(file, "utf8"));
  return cls.kind === "scaffold" ? cls : null;
}

export type EslintConfigClass =
  | { kind: "scaffold"; ignores: string[] }
  | { kind: "custom" };

/** Decide whether an `eslint.config.*` is the s2script scaffold (optionally with an ignore list)
 *  or something its author wrote. Comments and whitespace do not count as a modification. */
export function classifyEslintConfig(source: string): EslintConfigClass {
  const flat = stripJsonComments(source).replace(/\s+/g, " ").trim();
  if (SCAFFOLD_ESLINT.test(flat)) return { kind: "scaffold", ignores: [] };
  const m = SCAFFOLD_ESLINT_WITH_IGNORES.exec(flat);
  if (m) {
    try {
      const ignores: unknown = JSON.parse(m[1]!.replace(/,\s*\]$/, "]"));
      if (Array.isArray(ignores) && ignores.every((i) => typeof i === "string")) {
        return { kind: "scaffold", ignores: ignores as string[] };
      }
    } catch {
      /* not a plain string list: the author's own */
    }
  }
  return { kind: "custom" };
}

// A pattern naming dist (as a bare name, a directory, or a globstar on either side) is one the
// recommended config already ignores.
function coveredByRecommendedIgnores(pattern: string): boolean {
  const bare = (p: string): string => p.replace(/^\*\*\//, "").replace(/\/\*\*$/, "").replace(/\/$/, "");
  return RECOMMENDED_OXLINT_IGNORES.some((r) => bare(r) === bare(pattern));
}

// ---------------------------------------------------------------------------------------------
// JSON helpers

/** Parse a tsconfig-flavoured JSON document: comments and trailing commas allowed. */
function parseJsonc(text: string): unknown {
  const src = stripJsonComments(text);
  let out = "";
  for (let i = 0; i < src.length; ) {
    if (src[i] === '"') {
      // A string is copied whole: a ",}" inside one is content, not a trailing comma.
      const end = stringEnd(src, i);
      out += src.slice(i, end);
      i = end;
    } else if (src[i] === "," && /^\s*[}\]]/.test(src.slice(i + 1))) {
      i++;
    } else {
      out += src[i++];
    }
  }
  return JSON.parse(out);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The indent a JSON file already uses, so a rewrite keeps it. */
function detectIndent(text: string): string {
  return /\n([ \t]+)"/.exec(text)?.[1] ?? "  ";
}

function stringifyLike(original: string, value: unknown): string {
  return JSON.stringify(value, null, detectIndent(original)) + (original.endsWith("\n") ? "\n" : "");
}

function readSdkTypescriptVersion(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  // dist/cli.js → packages/sdk/package.json; src/migrate → packages/sdk/package.json
  for (const p of [join(here, "..", "package.json"), join(here, "..", "..", "package.json")]) {
    if (!existsSync(p)) continue;
    try {
      const pkg = JSON.parse(readFileSync(p, "utf8")) as { name?: string; dependencies?: Record<string, string> };
      const v = pkg.name === "@s2script/sdk" ? pkg.dependencies?.typescript : undefined;
      if (v) return v.replace(/^[\^~]/, "");
    } catch {
      /* try next */
    }
  }
  throw new Error("s2s migrate toolchain: cannot read the SDK's own package.json for its TypeScript version");
}

// ---------------------------------------------------------------------------------------------
// tsconfig rewriting

/** The end index (exclusive) of the `{…}` or `[…]` opening at `open`, skipping strings and comments. */
function matchBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      i = stringEnd(text, i) - 1;
    } else if (c === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      i = nl === -1 ? text.length : nl;
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (c === "{" || c === "[") {
      depth++;
    } else if (c === "}" || c === "]") {
      if (--depth === 0) return i + 1;
    }
  }
  return text.length;
}

/** The end index (exclusive) of the string literal opening at `start`. */
function stringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
  return i + 1;
}

/** Rewrite the VALUE strings (not the keys) inside the `"paths": {…}` block of `text`. */
function rewritePathsValues(text: string, map: (value: string) => string): string {
  const head = /"paths"\s*:\s*\{/.exec(text);
  if (!head) return text;
  const open = head.index + head[0].length - 1;
  const close = matchBracket(text, open);
  let out = "";
  let i = open;
  while (i < close) {
    if (text[i] !== '"') {
      out += text[i++];
      continue;
    }
    const end = stringEnd(text, i);
    const literal = text.slice(i, end);
    const isKey = /^\s*:/.test(text.slice(end, close));
    out += isKey ? literal : JSON.stringify(map(JSON.parse(literal) as string));
    i = end;
  }
  return text.slice(0, open) + out + text.slice(close);
}

/** Drop the `"baseUrl": "…"` property, and the comma it would otherwise leave dangling. */
function removeBaseUrl(text: string): string {
  const prop = String.raw`"baseUrl"\s*:\s*"(?:[^"\\]|\\.)*"`;
  // The last property: take the comma BEFORE it, so the one ahead of it does not dangle.
  const last = text.replace(new RegExp(`,\\s*${prop}(\\s*\\})`), "$1");
  if (last !== text) return last;
  // On a line of its own: take the whole line. Otherwise just the property and its comma.
  const line = text.replace(new RegExp(`^[ \\t]*${prop}[ \\t]*,?[ \\t]*\\r?\\n`, "m"), "");
  return line !== text ? line : text.replace(new RegExp(`${prop}\\s*,?\\s*`), "");
}

/** `paths` targets resolve against `baseUrl` when there is one and against the tsconfig's own
 *  directory otherwise; TypeScript 7 has only the second, and wants a leading `./`. */
function relativizePathTarget(target: string, base: string): string {
  // `${configDir}` is already anchored (to the config a build finally uses), whatever baseUrl says.
  if (isAbsolute(target) || /^[a-zA-Z]:[\\/]/.test(target) || target.startsWith("${configDir}")) return target;
  const joined = posix.normalize(posix.join(base.replace(/\\/g, "/"), target.replace(/\\/g, "/")));
  return joined.startsWith("../") || joined === ".." ? joined : `./${joined}`;
}

function isOldScaffoldEs(v: unknown): v is string {
  return typeof v === "string" && OLD_SCAFFOLD_ES.includes(v.toLowerCase());
}

interface BaseUrlInEffect {
  /** The absolute directory `baseUrl` names. */
  dir: string;
  /** The config that declares it. */
  file: string;
}

/** The `baseUrl` in effect for `file` — its own or the nearest one up its `extends` chain — or
 *  null. Only relative-file `extends` are followed. */
function effectiveBaseUrl(file: string, seen = new Set<string>()): BaseUrlInEffect | null {
  if (seen.has(file) || !existsSync(file)) return null;
  seen.add(file);
  let cfg: unknown;
  try {
    cfg = parseJsonc(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
  if (!isRecord(cfg)) return null;
  const co = cfg.compilerOptions;
  if (isRecord(co) && typeof co.baseUrl === "string") return { dir: resolve(dirname(file), co.baseUrl), file };
  const parents = typeof cfg.extends === "string" ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : [];
  for (const parent of [...parents].reverse()) {
    if (typeof parent !== "string" || !parent.startsWith(".")) continue;
    const abs = resolve(dirname(file), parent.endsWith(".json") ? parent : `${parent}.json`);
    const found = effectiveBaseUrl(abs, seen);
    if (found) return found;
  }
  return null;
}

/** The `paths` that `file` inherits through its `extends` chain (its own excluded), exactly as the
 *  ancestor wrote them, or null. */
function inheritedPaths(file: string): Record<string, unknown> | null {
  const seen = new Set<string>([file]);
  const visit = (from: string): Record<string, unknown> | null => {
    let cfg: unknown;
    try {
      cfg = parseJsonc(readFileSync(from, "utf8"));
    } catch {
      return null;
    }
    if (!isRecord(cfg)) return null;
    const parents = typeof cfg.extends === "string" ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : [];
    for (const parent of [...parents].reverse()) {
      if (typeof parent !== "string" || !parent.startsWith(".")) continue;
      const abs = resolve(dirname(from), parent.endsWith(".json") ? parent : `${parent}.json`);
      if (seen.has(abs) || !existsSync(abs)) continue;
      seen.add(abs);
      let parentCfg: unknown;
      try {
        parentCfg = parseJsonc(readFileSync(abs, "utf8"));
      } catch {
        continue;
      }
      if (isRecord(parentCfg) && isRecord(parentCfg.compilerOptions) && isRecord(parentCfg.compilerOptions.paths)) {
        return parentCfg.compilerOptions.paths;
      }
      const deeper = visit(abs);
      if (deeper) return deeper;
    }
    return null;
  };
  return visit(file);
}

function mapPathTargets(paths: Record<string, unknown>, base: string): { mapped: Record<string, unknown>; changed: boolean } {
  const mapped: Record<string, unknown> = {};
  let changed = false;
  for (const [key, targets] of Object.entries(paths)) {
    mapped[key] = Array.isArray(targets)
      ? targets.map((t) => {
          if (typeof t !== "string") return t;
          const next = relativizePathTarget(t, base);
          if (next !== t) changed = true;
          return next;
        })
      : targets;
  }
  return { mapped, changed };
}

/** Put `"paths": {…}` where `"baseUrl": "…"` was, indented like the line it replaces. */
function replaceBaseUrlWithPaths(text: string, paths: Record<string, unknown>): string {
  const prop = /^([ \t]*)"baseUrl"\s*:\s*"(?:[^"\\]|\\.)*"/m.exec(text);
  if (prop) {
    const body = JSON.stringify(paths, null, detectIndent(text)).replace(/\n/g, `\n${prop[1]}`);
    return text.slice(0, prop.index) + `${prop[1]}"paths": ${body}` + text.slice(prop.index + prop[0].length);
  }
  return text.replace(/"baseUrl"\s*:\s*"(?:[^"\\]|\\.)*"/, () => `"paths": ${JSON.stringify(paths)}`);
}

interface TsconfigEdit {
  text: string;
  details: string[];
  warnings: string[];
}

/**
 * Compute the new text of one tsconfig, or null when it is already in the new shape. `baseDir` is
 * the absolute `baseUrl` in effect (own or inherited), resolved by the caller BEFORE any file is
 * rewritten so a parent's removal cannot change what a child's `paths` meant.
 */
export function migrateTsconfigText(
  text: string,
  fileDir: string,
  baseDir: string | null,
  inherited: Record<string, unknown> | null = null,
  opts: { keepEsLevel?: boolean } = {},
): TsconfigEdit | null {
  const cfg = parseJsonc(text);
  if (!isRecord(cfg) || !isRecord(cfg.compilerOptions)) return null;
  const co = cfg.compilerOptions;
  const details: string[] = [];
  const warnings: string[] = [];
  const expected = structuredClone(co);
  let out = text;

  const base = baseDir === null ? "." : relative(fileDir, baseDir) || ".";
  if (isRecord(co.paths)) {
    const { mapped, changed } = mapPathTargets(co.paths, base);
    if (changed) {
      expected.paths = mapped;
      out = rewritePathsValues(out, (t) => relativizePathTarget(t, base));
      details.push("made paths relative to the tsconfig");
    }
  }
  if (typeof co.baseUrl === "string") {
    delete expected.baseUrl;
    if (!isRecord(co.paths) && inherited) {
      // The inherited `paths` resolved against THIS file's baseUrl. Without it they would resolve
      // against the file that declares them, so pin their current meaning here.
      const { mapped } = mapPathTargets(inherited, base);
      expected.paths = mapped;
      out = replaceBaseUrlWithPaths(out, mapped);
      details.push(`removed baseUrl ${JSON.stringify(co.baseUrl)}; restated the inherited paths relative to this file`);
    } else {
      out = removeBaseUrl(out);
      details.push(`removed baseUrl ${JSON.stringify(co.baseUrl)}`);
    }
    warnings.push(
      "an import that resolved a bare specifier through baseUrl alone (no paths entry) needs a paths entry now",
    );
  }
  // `keepEsLevel`: the project stays on its old TypeScript (see the kept-ESLint case), which
  // rejects ES2026. Removing baseUrl is still right there — `paths` without it has worked since 4.1.
  const moveEs = opts.keepEsLevel !== true;
  if (moveEs && isOldScaffoldEs(co.target)) {
    expected.target = sharedCompilerOptionsJson.target;
    out = out.replace(/("target"\s*:\s*)"[^"]*"/, `$1"${sharedCompilerOptionsJson.target}"`);
    details.push(`target ${co.target} -> ${sharedCompilerOptionsJson.target}`);
  }
  if (moveEs && Array.isArray(co.lib) && co.lib.length === 1 && isOldScaffoldEs(co.lib[0])) {
    const lib = [...sharedCompilerOptionsJson.lib];
    expected.lib = lib;
    out = out.replace(/^([ \t]*)("lib"\s*:\s*)\[(\s*)"[^"]*"\s*\]/m, (_w, lead: string, key: string, gap: string) => {
      if (!gap.includes("\n")) return `${lead}${key}[${lib.map((l) => `"${l}"`).join(", ")}]`;
      const inner = lead + (detectIndent(text).length <= lead.length ? detectIndent(text) : "  ");
      return `${lead}${key}[\n${lib.map((l) => `${inner}"${l}"`).join(",\n")}\n${lead}]`;
    });
    details.push(`lib ${JSON.stringify(co.lib)} -> ${JSON.stringify(lib)}`);
  }
  if (details.length === 0) return null;

  // The edits above are textual so comments and layout survive. Prove they produced exactly the
  // intended document; if not (an unusual layout), fall back to a plain rewrite when that loses
  // nothing, and otherwise refuse rather than guess.
  const want = { ...cfg, compilerOptions: expected };
  let ok = false;
  try {
    ok = isDeepStrictEqual(parseJsonc(out), want);
  } catch {
    ok = false;
  }
  if (!ok) {
    if (stripJsonComments(text) !== text) {
      throw new Error("could not be edited without disturbing its comments");
    }
    out = stringifyLike(text, want);
  }
  return { text: out, details, warnings };
}

function findTsconfigs(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name));
      } else if (entry.isFile() && /^tsconfig(\..+)?\.json$/.test(entry.name)) {
        out.push(join(dir, entry.name));
      }
    }
  };
  walk(root);
  return out.sort();
}

/** The relative-file `extends` targets of `file` that exist, as absolute paths. */
function extendsTargets(file: string): string[] {
  let cfg: unknown;
  try {
    cfg = parseJsonc(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!isRecord(cfg)) return [];
  const parents = typeof cfg.extends === "string" ? [cfg.extends] : Array.isArray(cfg.extends) ? cfg.extends : [];
  return parents
    .filter((p): p is string => typeof p === "string" && p.startsWith("."))
    .map((p) => resolve(dirname(file), p.endsWith(".json") ? p : `${p}.json`))
    .filter((abs) => existsSync(abs));
}

/** `files` plus every config they extend that lives in this project under another name (a
 *  `base.json`, say): a shared base is where `baseUrl`, `target` and `lib` usually sit. */
function withExtendedConfigs(files: string[], root: string): string[] {
  const all = new Set(files);
  const queue = [...files];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    for (const parent of extendsTargets(file)) {
      const within = relative(root, parent);
      if (all.has(parent) || within.startsWith("..") || isAbsolute(within)) continue;
      if (within.split(/[\\/]/).some((seg) => SKIP_DIRS.has(seg))) continue;
      all.add(parent);
      queue.push(parent);
    }
  }
  return [...all].sort();
}

// ---------------------------------------------------------------------------------------------
// The migration

function readPackageJson(dir: string): { text: string; pkg: Record<string, unknown> } | null {
  const file = join(dir, "package.json");
  if (!existsSync(file)) return null;
  const text = readFileSync(file, "utf8");
  const pkg: unknown = JSON.parse(text);
  if (!isRecord(pkg)) throw new Error(`${file} is not a JSON object`);
  return { text, pkg };
}

/** The root plus every workspace member that carries a package.json. */
function packageDirs(root: string, pkg: WorkspacePackageJson): string[] {
  const globs = [
    ...workspaceGlobs(pkg.workspaces),
    ...pnpmWorkspaceGlobs(root),
    ...(pkg.s2script?.workspace?.plugins ?? []),
    ...(pkg.s2script?.workspace?.bundles ?? []),
  ];
  const dirs = new Set<string>([root]);
  for (const glob of globs) {
    if (typeof glob !== "string") continue;
    for (const rel of expandDirGlob(root, glob)) {
      const abs = join(root, rel);
      if (existsSync(join(abs, "package.json"))) dirs.add(abs);
    }
  }
  return [...dirs];
}

function bumpedTypescript(spec: unknown, version: string): string | null {
  if (typeof spec !== "string") return null;
  const m = /^([\^~]|>=)?\s*(\d+)(\.[\dx*]+){0,2}$/.exec(spec.trim());
  if (!m || Number(m[2]) >= 7) return null;
  return `${m[1] === "^" || m[1] === "~" ? m[1] : ""}${version}`;
}

/**
 * Migrate the project at `dir` (a standalone plugin or library, or a workspace root; a workspace
 * member resolves to its root). Returns every change made — or, with `dryRun`, every change that
 * would be made. Throws only when there is no project to migrate.
 */
export function migrateToolchain(dir: string, opts: MigrateToolchainOptions = {}): ToolchainReport {
  const dryRun = opts.dryRun === true;
  const start = resolve(dir);
  const root = findWorkspaceRoot(start) ?? start;
  const rootPkg = readPackageJson(root);
  if (!rootPkg) throw new Error(`s2s migrate toolchain: no package.json in ${root}`);
  const kind = (rootPkg.pkg as WorkspacePackageJson).s2script?.workspace ? "workspace" : "standalone";

  const changes: ToolchainChange[] = [];
  const warnings: string[] = [];
  const rel = (abs: string): string => relative(root, abs).replace(/\\/g, "/") || ".";
  const record = (abs: string, action: ToolchainChange["action"], detail: string): void => {
    changes.push({ file: rel(abs), action, detail });
  };
  const dirs = packageDirs(root, rootPkg.pkg as WorkspacePackageJson);

  // --- 1. eslint.config.* ------------------------------------------------------------------
  const carriedIgnores: string[] = [];
  let customEslint = false;
  for (const pkgDir of dirs) {
    for (const name of ESLINT_CONFIG_NAMES) {
      const file = join(pkgDir, name);
      if (!existsSync(file)) continue;
      const cls = eslintConfigToDelete(file);
      if (cls === null) {
        customEslint = true;
        warnings.push(
          `${rel(file)} is not the s2script scaffold, so it was left alone, together with what it ` +
            `needs to keep running: the eslint devDependencies, the current typescript version ` +
            `(typescript-eslint does not run on TypeScript 7), and every tsconfig's target and lib ` +
            `(ES2026 needs TypeScript 7). s2s build no longer reads the file: its ` +
            `rules now run only if you run ESLint yourself. Move what you still need into ` +
            `.oxlintrc.json, delete the file, and run this command again to finish.`,
        );
        continue;
      }
      for (const pattern of cls.ignores) {
        // Member-relative patterns would need re-rooting; the scaffold shape only ever sat at a root.
        if (!coveredByRecommendedIgnores(pattern) && !carriedIgnores.includes(pattern)) carriedIgnores.push(pattern);
      }
      record(
        file,
        "delete",
        cls.ignores.length ? "s2script scaffold plus an ignore list (carried into .oxlintrc.json)" : "unmodified s2script scaffold",
      );
      if (!dryRun) rmSync(file);
    }
  }

  // --- 2. .oxlintrc.json -------------------------------------------------------------------
  const existingOxlint = OXLINT_CONFIG_NAMES.find((n) => existsSync(join(root, n)));
  if (!existingOxlint) {
    const file = join(root, ".oxlintrc.json");
    record(
      file,
      "create",
      carriedIgnores.length
        ? `recommended oxlint config, also ignoring ${carriedIgnores.join(", ")}`
        : "recommended oxlint config",
    );
    if (!dryRun) writeFileSync(file, oxlintrcJson({ ignorePatterns: carriedIgnores }));
  } else if (carriedIgnores.length) {
    warnings.push(
      `${existingOxlint} already exists and was not changed; add ${carriedIgnores.join(", ")} to its ` +
        `ignorePatterns if the old ESLint ignore list should still apply.`,
    );
  }

  // --- 3. package.json files ---------------------------------------------------------------
  const tsVersion = opts.typescriptVersion ?? readSdkTypescriptVersion();
  for (const pkgDir of dirs) {
    const read = pkgDir === root ? rootPkg : readPackageJson(pkgDir);
    if (!read) continue;
    const { text, pkg } = read;
    const details: string[] = [];
    const dev = isRecord(pkg.devDependencies) ? pkg.devDependencies : undefined;
    const deps = isRecord(pkg.dependencies) ? pkg.dependencies : undefined;

    if (dev && !customEslint) {
      for (const name of ESLINT_DEPS) {
        if (name in dev) {
          delete dev[name];
          details.push(`removed devDependency ${name}`);
        }
      }
    }
    // With ESLint gone, a `lint` script that runs it can only fail. A bare `eslint [paths]` is
    // the same job oxlint now does; anything more involved is the author's to rewrite.
    if (!customEslint && isRecord(pkg.scripts) && typeof pkg.scripts.lint === "string") {
      const lint = pkg.scripts.lint;
      if (/^eslint(\s+(?!-)[\w./*-]+)*\s*$/.test(lint)) {
        pkg.scripts.lint = "oxlint";
        details.push(`script lint: ${JSON.stringify(lint)} -> "oxlint"`);
      } else if (/\beslint\b/.test(lint)) {
        warnings.push(
          `${rel(join(pkgDir, "package.json"))}: the lint script (${JSON.stringify(lint)}) still runs ESLint, ` +
            `which this project no longer installs. Change it to run oxlint.`,
        );
      }
    }
    if (dev && !customEslint) {
      const next = bumpedTypescript(dev.typescript, tsVersion);
      if (next !== null) {
        details.push(`typescript ${String(dev.typescript)} -> ${next}`);
        dev.typescript = next;
      }
    }
    if (pkgDir === root) {
      const devOut = dev ?? {};
      for (const [name, version] of Object.entries(oxlintDevDeps())) {
        if (name in devOut || (deps && name in deps)) continue;
        devOut[name] = version;
        details.push(`added devDependency ${name}@${version}`);
      }
      if (!dev && Object.keys(devOut).length) pkg.devDependencies = devOut;
      const scripts = isRecord(pkg.scripts) ? pkg.scripts : {};
      if (!("lint" in scripts)) {
        scripts.lint = "oxlint";
        pkg.scripts = scripts;
        details.push('added script lint: "oxlint"');
      }
    }
    if (details.length === 0) continue;
    const file = join(pkgDir, "package.json");
    record(file, "edit", details.join("; "));
    if (!dryRun) writeFileSync(file, stringifyLike(text, pkg));
  }

  // --- 4. tsconfig*.json -------------------------------------------------------------------
  const tsconfigs = withExtendedConfigs(findTsconfigs(root), root);
  // Resolve every inherited baseUrl and paths first: step by step, a rewritten parent would hide them.
  const bases = new Map(tsconfigs.map((f) => [f, effectiveBaseUrl(f)]));
  const inherited = new Map(tsconfigs.map((f) => [f, inheritedPaths(f)]));
  const edits = new Map<string, TsconfigEdit>();
  // Configs whose own baseUrl stays: not ours to edit (outside the project), or refused below.
  const baseUrlStays = new Set<string>();
  for (const base of bases.values()) if (base && !tsconfigs.includes(base.file)) baseUrlStays.add(base.file);
  for (const file of tsconfigs) {
    try {
      const edit = migrateTsconfigText(readFileSync(file, "utf8"), dirname(file), bases.get(file)?.dir ?? null, inherited.get(file) ?? null, {
        keepEsLevel: customEslint,
      });
      if (edit) edits.set(file, edit);
    } catch (e) {
      warnings.push(`${rel(file)} was left alone: ${e instanceof Error ? e.message : String(e)}`);
      if (bases.get(file)?.file === file) baseUrlStays.add(file);
    }
  }
  for (const file of tsconfigs) {
    const edit = edits.get(file);
    if (!edit) continue;
    const base = bases.get(file);
    if (base && base.file !== file && baseUrlStays.has(base.file)) {
      // The inherited baseUrl is still in effect afterwards, so this file's paths still resolve
      // against it. Rewriting them would change what they mean — and again on every later run.
      warnings.push(
        `${rel(file)} was left alone: it inherits baseUrl from ${rel(base.file)}, which this command does not ` +
          `change. Remove that baseUrl first, then run this command again.`,
      );
      continue;
    }
    record(file, "edit", edit.details.join("; "));
    for (const w of edit.warnings) warnings.push(`${rel(file)}: ${w}`);
    if (!dryRun) writeFileSync(file, edit.text);
  }

  return { root, kind, dryRun, changes, warnings };
}

/** The human-readable report `s2s migrate toolchain` prints. */
export function formatToolchainReport(report: ToolchainReport): string {
  const lines = [
    `s2s migrate toolchain: ${report.kind === "workspace" ? "workspace" : "project"} at ${report.root}` +
      (report.dryRun ? " (dry run, nothing written)" : ""),
  ];
  for (const c of report.changes) lines.push(`  ${c.action.padEnd(6)} ${c.file}: ${c.detail}`);
  for (const w of report.warnings) lines.push(`  warning: ${w}`);
  const n = report.changes.length;
  if (n === 0) lines.push("Nothing to change: already on the current toolchain.");
  else if (report.dryRun) lines.push(`${n} change${n === 1 ? "" : "s"} would be made. Run without --dry-run to apply.`);
  else lines.push(`${n} change${n === 1 ? "" : "s"} made. Run your package manager's install to update the lockfile.`);
  return lines.join("\n");
}

// ---------------------------------------------------------------------------------------------
// The `s2s build` hint

/**
 * One line naming the tooling files in `dirs` (the directory being built and its workspace root)
 * that `s2s migrate toolchain` would still change, or null when there are none. It asks the same
 * questions the migration does — a hand-written ESLint config the command leaves alone is not
 * reported, because running the command would not make the line go away. Cheap on purpose —
 * `s2s build` calls it on every run: a few `existsSync` and at most a handful of small reads per
 * directory.
 */
export function legacyToolchainWarning(dirs: readonly string[]): string | null {
  const found: string[] = [];
  const cwd = process.cwd();
  const show = (abs: string): string => relative(cwd, abs).replace(/\\/g, "/") || ".";
  for (const dir of new Set(dirs.map((d) => resolve(d)))) {
    for (const name of ESLINT_CONFIG_NAMES) {
      const file = join(dir, name);
      try {
        if (existsSync(file) && eslintConfigToDelete(file)) found.push(`${show(file)} (no longer read by s2s build)`);
      } catch {
        /* unreadable: nothing to say about it */
      }
    }
    for (const name of ["tsconfig.json", "tsconfig.base.json"]) {
      const file = join(dir, name);
      try {
        if (!statSync(file).isFile()) continue;
        const text = readFileSync(file, "utf8");
        const cfg = parseJsonc(text);
        if (!isRecord(cfg) || !isRecord(cfg.compilerOptions) || typeof cfg.compilerOptions.baseUrl !== "string") continue;
        // Throws when the migration would refuse the file; then the command cannot help either.
        if (migrateTsconfigText(text, dir, effectiveBaseUrl(file)?.dir ?? null, inheritedPaths(file))) {
          found.push(`${show(file)} (sets baseUrl, which TypeScript 7 rejects)`);
        }
      } catch {
        /* absent, unreadable, or not migratable: nothing to say about it */
      }
    }
  }
  if (found.length === 0) return null;
  return `warning: ${found.join(", ")}. Run "s2s migrate toolchain" to update this project's tooling files.`;
}
