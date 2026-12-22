/**
 * The module-resolution part of a project's own `tsconfig.json`: `paths` and `baseUrl`.
 *
 * The bundler does not let esbuild read that file (see `pluginEsbuildOptions`), but one thing in
 * it did shape which bundles could be built: an import that only resolves through `paths` or
 * `baseUrl`, typed for the gate by a hand-written `declare module`. This reads those two
 * settings the way esbuild did — nearest `tsconfig.json`, `extends` followed, the nearest
 * definition winning, each resolved against the file that wrote it — so such a project still
 * bundles. Everything else in the file stays unread.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { stripJsonComments } from "./gamedata/jsonc.ts";

export interface ProjectPaths {
  /** Absolute. Bare imports resolve against it, and so do non-relative `paths` targets. */
  baseUrl?: string;
  /** Pattern → targets, every target absolute. */
  paths?: Record<string, string[]>;
}

/** Drop the trailing commas tsconfig allows and JSON does not, leaving strings alone. */
function stripTrailingCommas(src: string): string {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"') {
      const start = i++;
      while (i < src.length && src[i] !== '"') i += src[i] === "\\" ? 2 : 1;
      out += src.slice(start, i + 1);
      continue;
    }
    if (c === ",") {
      let j = i + 1;
      while (j < src.length && /\s/.test(src[j]!)) j++;
      if (src[j] === "}" || src[j] === "]") continue;
    }
    out += c;
  }
  return out;
}

function readConfig(file: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(stripTrailingCommas(stripJsonComments(readFileSync(file, "utf8"))));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    // Editor-only file: one the bundler cannot read contributes nothing, as if it were absent.
    return undefined;
  }
}

/** Where an `extends` entry points: a path beside the config, or a package's config. */
function resolveExtends(spec: string, fromDir: string): string | undefined {
  if (spec.startsWith(".") || isAbsolute(spec)) {
    const base = resolve(fromDir, spec);
    return [base, `${base}.json`].find((p) => existsSync(p) && statSync(p).isFile());
  }
  const req = createRequire(join(fromDir, "tsconfig.json"));
  for (const candidate of [spec, `${spec}.json`, `${spec}/tsconfig.json`]) {
    try {
      return req.resolve(candidate);
    } catch {
      // try the next spelling
    }
  }
  return undefined;
}

/** `configDir` is the directory of the project's own tsconfig.json, the one the chain starts
 *  from: `${configDir}` means that directory even when an inherited config writes it. */
function load(file: string, configDir: string, seen: Set<string>): ProjectPaths {
  if (seen.has(file)) return {};
  seen.add(file);
  const config = readConfig(file);
  if (!config) return {};
  const dir = dirname(file);

  // Inherited first; a later `extends` entry overrides an earlier one, and this file overrides all.
  let out: ProjectPaths = {};
  const ext = config.extends;
  for (const spec of Array.isArray(ext) ? ext : ext === undefined ? [] : [ext]) {
    if (typeof spec !== "string") continue;
    const parent = resolveExtends(spec, dir);
    if (parent) out = { ...out, ...load(parent, configDir, seen) };
  }

  const co = config.compilerOptions;
  if (!co || typeof co !== "object") return out;
  const { baseUrl, paths } = co as { baseUrl?: unknown; paths?: unknown };
  if (typeof baseUrl === "string") out.baseUrl = resolve(dir, baseUrl.replace("${configDir}", configDir));
  if (paths && typeof paths === "object") {
    // Targets resolve against the baseUrl in effect where `paths` is written, else that file.
    const root = out.baseUrl ?? dir;
    const absolute: Record<string, string[]> = {};
    for (const [pattern, targets] of Object.entries(paths as Record<string, unknown>)) {
      if (!Array.isArray(targets)) continue;
      absolute[pattern] = targets
        .filter((t): t is string => typeof t === "string")
        .map((t) => resolve(root, t.replace("${configDir}", configDir)));
    }
    out.paths = absolute;
  }
  return out;
}

/** `paths` and `baseUrl` in effect for the project at `projectDir`, from the nearest
 *  `tsconfig.json` at or above it. Empty when there is none or it sets neither. */
export function projectPaths(projectDir: string): ProjectPaths {
  for (let dir = resolve(projectDir); ; dir = dirname(dir)) {
    const file = join(dir, "tsconfig.json");
    if (existsSync(file)) return load(file, dir, new Set());
    if (dirname(dir) === dir) return {};
  }
}
