/**
 * buildPlugin: reads a plugin directory, bundles the TypeScript entry with
 * esbuild (CJS, @s2script/* external), derives manifest.json, and zips both
 * into <dir>/dist/<sanitized-id>.s2sp.
 *
 * The .s2sp format is consumed by core's read_s2sp (loader.rs):
 *   - zip must contain exactly "manifest.json" + "plugin.js"
 *   - manifest.json must have keys: id, version, apiVersion (serde rename on
 *     api_version field in loader::Manifest), pluginDependencies, publishes
 */

import * as esbuild from "esbuild";
import { zipSync } from "fflate";
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve, join } from "node:path";
import { typecheckPlugin, formatDiagnostics } from "./typecheck/typecheck.ts";
import { validateConfigBlock } from "./config-validate.ts";
import { assertPublishesTypes, hasPublishes } from "./publish-gate.ts";
import { derivePublishes, hashContract, expandPublishes } from "./publishes.ts";
import { STAMPED_API_VERSION } from "./api-version.ts";
import { localContractPath } from "./contracts.ts";
import { resolveSiblingContracts, shadowedCopyWarning } from "./workspace/siblings.ts";
import { assertLibrariesResolved, librariesRoot } from "./libraries.ts";
import { assertNoNpmRuntimeDeps } from "./npm-deps-gate.ts";
import { packageKind, buildLibrary } from "./build-library.ts";
import { scanPluginProgram } from "./publish-scan.ts";
import { runGateChecks } from "./checks/index.ts";
import { pluginEsbuildOptions } from "./tsconfig-shared.ts";
import { loadPluginGamedata } from "./gamedata/load.ts";
import { generateGamedataTypes, generateHookTypes } from "./gamedata/gen-types.ts";
import { loadEngineFunctions, engineFunctionsArchive, engineFunctionsManifest } from "./engine-functions/archive.ts";
import { emitEngineFunctionTypes } from "./engine-functions/emit-dts.ts";

/** Shape of plugin package.json (the fields we care about). */
interface PluginPackageJson {
  name: string;
  version: string;
  /** npm standard fields; the build copies them into the manifest for `sm plugins info`. */
  description?: string;
  author?: string | { name?: string; email?: string; url?: string };
  homepage?: string;
  main?: string;
  types?: string;
  s2script?: {
    apiVersion?: string;
    interfaceProtocol?: number;
    main?: string;
    /** Absent means "plugin" — see `packageKind` (libraries.ts). Read here only so `packageKind(pkg)`
     *  below satisfies its own parameter type; DeployablePkgJson (registry/deploy.ts) declares the
     *  identical field for the identical reason. */
    kind?: string;
    pluginDependencies?: Record<string, string>;
    optionalPluginDependencies?: Record<string, string>;
    publishes?: string | Record<string, string>;
    config?: Record<string, unknown>;
    /** Path (relative to the plugin dir) of this plugin's own gamedata (JSONC). */
    gamedata?: string;
    /** Optional: the build derives `engine:calls` / `engine:hooks` from the gamedata. Informational. */
    permissions?: string[];
    /** Build-time packages bundled INTO this plugin's .s2sp — see libraries.ts. */
    libraries?: Record<string, string>;
    /** Native extensions this plugin imports (`name → range`), resolved by the host at load. */
    extensions?: Record<string, string>;
  };
  /** npm build-deps only (per CLAUDE.md); gated by npm-deps-gate.ts before the libraries check. */
  dependencies?: Record<string, string>;
}

/** npm's `author` is a string ("Name <email> (url)") or an object; the manifest carries the name. */
export function authorName(author: PluginPackageJson["author"]): string | undefined {
  const raw = typeof author === "string" ? author.replace(/\s*[<(].*$/, "") : author?.name;
  const name = raw?.trim();
  return name ? name : undefined;
}

/** The descriptive manifest fields (`description`, `author`, `url`) a package.json supplies. */
export function pluginInfo(pkg: Pick<PluginPackageJson, "description" | "author" | "homepage">): Record<string, string> {
  const info: Record<string, string> = {};
  const description = pkg.description?.trim();
  if (description) info.description = description;
  const author = authorName(pkg.author);
  if (author) info.author = author;
  const url = pkg.homepage?.trim();
  if (url) info.url = url;
  return info;
}

/**
 * Bundle the plugin at `dir`, produce a .s2sp archive, return the output path.
 * @param dir         Path to the plugin directory (absolute or relative to cwd).
 * @param packagesDir Optional path to packages/ or node_modules/@s2script (for @s2script/* .d.ts).
 *                    When omitted, resolved via env / monorepo / plugin node_modules.
 */
export async function buildPlugin(dir: string, packagesDir?: string): Promise<string> {
  const absDir = resolve(dir);

  // --- Read package.json ONCE; every step below reuses this parse. ---
  const pkgPath = join(absDir, "package.json");
  const pkg: PluginPackageJson = JSON.parse(readFileSync(pkgPath, "utf8"));

  // A library is build-time code with no manifest fields loader.rs's Manifest requires
  // (pluginDependencies/publishes are a LOADED plugin's runtime contract) and no ledgered
  // lifecycle — buildLibrary/buildPackage is the only correct path for one.
  if (packageKind(pkg) === "library") {
    throw new Error(`${pkgPath} is s2script.kind="library" — build it with buildLibrary/buildPackage`);
  }

  const s2 = pkg.s2script ?? {};

  // --- Cheap fail-fast: config block shape (no program needed). ---
  const config = s2.config ?? undefined;
  if (config !== undefined) {
    const cfgErrs = validateConfigBlock(config);
    if (cfgErrs.length) throw new Error(`invalid s2script.config:\n  ${cfgErrs.join("\n  ")}`);
  }

  // Runtime `dependencies` gate: plugins run in bare V8, so a registry-installed npm package
  // builds green and dies on a live server, far from its cause. Catch it before we ever reach
  // esbuild. Must run before assertLibrariesResolved so the error names THIS problem, not a
  // downstream missing-library one.
  assertNoNpmRuntimeDeps(pkg, absDir);

  // Vendored libraries: fail fast and actionably BEFORE the typecheck gate, so a missing
  // one reads as "run s2s add" rather than a pile of TS2307s.
  const libraries = s2.libraries ?? {};

  // A name declared in BOTH s2script.libraries and s2script.pluginDependencies/
  // optionalPluginDependencies is ambiguous in a way nothing downstream catches cleanly: tsc's
  // `paths` merge (typecheck.ts's `{ ...contractPaths, ...libraryPaths }`) silently lets whichever
  // one is spread SECOND win the name, and the program typechecks clean either way — there is no
  // TS error to notice. esbuild then bundles or externalizes the name independently of which one
  // tsc happened to pick, so the manifest's `compiledAgainst` hash can end up bound to a contract
  // tsc never actually compiled against, with the loader's drift check none the wiser. A library
  // (build-time code bundled INTO this .s2sp) and an inter-plugin dependency (a runtime proxy the
  // host resolves) are two different systems; they must never share a name. Refuse it here, before
  // either one runs.
  const pluginDepNames = new Set([
    ...Object.keys(s2.pluginDependencies ?? {}),
    ...Object.keys(s2.optionalPluginDependencies ?? {}),
  ]);
  for (const name of Object.keys(libraries)) {
    if (pluginDepNames.has(name)) {
      throw new Error(
        `${JSON.stringify(name)} is declared in BOTH s2script.libraries and s2script.` +
          `pluginDependencies/optionalPluginDependencies — pick one: a library is build-time code ` +
          `bundled into this .s2sp, an inter-plugin dependency is a runtime proxy resolved by the ` +
          `host at load; the two cannot share a name`,
      );
    }
  }

  // A native extension is a third kind of name: a module the host builds from a shared library in
  // addons/s2script/extensions/. It cannot also be a library or an inter-plugin dependency.
  const extensions = s2.extensions ?? {};
  for (const name of Object.keys(extensions)) {
    if (pluginDepNames.has(name) || Object.hasOwn(libraries, name)) {
      throw new Error(
        `${JSON.stringify(name)} is declared in s2script.extensions and also as a library or plugin ` +
          `dependency — a native extension is resolved by the host from addons/s2script/extensions/, ` +
          `so it cannot share a name with either`,
      );
    }
    if (name.startsWith("@s2script/sdk")) {
      throw new Error(`${JSON.stringify(name)}: s2script.extensions cannot name an @s2script/sdk module`);
    }
  }

  const librariesResolved = assertLibrariesResolved(absDir, libraries, STAMPED_API_VERSION);

  // --- Cheap fail-fast: the plugin's own gamedata (declared engine calls). Parsed and validated
  //     BEFORE the typecheck gate so a bad descriptor is reported as a gamedata error rather than
  //     as a downstream TS error, and so the generated types exist for the gate below. ---
  const permissions: string[] = Array.isArray(s2.permissions) ? s2.permissions : [];
  const gamedata = loadPluginGamedata(absDir, pkg);
  const engineFunctions = loadEngineFunctions(absDir, pkg.name);
  const derivedFunctions = engineFunctions ? engineFunctionsManifest(engineFunctions) : undefined;
  if (derivedFunctions) {
    for (const permission of derivedFunctions.permissions) {
      const v1NeedsPermission = permission === 'engine:calls'
        ? Boolean(gamedata?.calls && Object.keys(gamedata.calls).length)
        : Boolean(gamedata?.hooks && Object.keys(gamedata.hooks).length);
      if (permissions.includes(permission) && !v1NeedsPermission) {
        throw new Error(`remove authored ${permission} from s2script.permissions: gamedata/functions.jsonc derives it automatically`);
      }
    }
    mkdirSync(join(absDir, '.s2script'), { recursive: true });
    writeFileSync(join(absDir, '.s2script', 'engine-functions.d.ts'), emitEngineFunctionTypes(engineFunctions));
    console.log(`engine functions: derived permissions ${derivedFunctions.permissions.join(', ') || '(none)'}`);
    for (const f of derivedFunctions.summary.functions) {
      if (f.mutates || f.suppresses) console.log(`engine functions: ${f.canonicalId} risks ${[f.mutates ? 'mutation' : '', f.suppresses ? 'suppression' : ''].filter(Boolean).join(', ')}`);
    }
  } else {
    rmSync(join(absDir, '.s2script', 'engine-functions.d.ts'), { force: true });
  }
  if (gamedata) {
    // Layout is data, semantics are code: the EngineCalls types are DERIVED from the gamedata.
    // Written before the gate so a wrong arity/arg type at a call site fails the build (the file
    // is a typecheck root — see typecheck.ts generatedDeclarationFiles).
    const genDir = join(absDir, ".s2script");
    mkdirSync(genDir, { recursive: true });
    writeFileSync(join(genDir, "gamedata.d.ts"), generateGamedataTypes(gamedata));
    if (gamedata.hooks && Object.keys(gamedata.hooks).length) {
      writeFileSync(join(genDir, "hooks.d.ts"), generateHookTypes(gamedata));
    } else {
      rmSync(join(genDir, "hooks.d.ts"), { force: true });
    }
  } else {
    // No gamedata: DELETE any previously generated types. Leaving them behind is not merely untidy —
    // typecheck.ts loads the file as a root, so a stale copy makes the gate certify Engine.call()s
    // that the emitted .s2sp (which now carries no gamedata.json) provably cannot make. Same hazard
    // when a call is renamed or dropped, which is why this runs unconditionally rather than only
    // when the gamedata key is removed.
    rmSync(join(absDir, ".s2script", "gamedata.d.ts"), { force: true });
    rmSync(join(absDir, ".s2script", "hooks.d.ts"), { force: true });
  }

  // --- Workspace siblings (design spec 2026-07-27 §5.3): which declared dependencies resolve to a
  //     producer sitting right here on disk. Resolved BEFORE the gate so the two named sibling
  //     errors (§11 — a sibling with no `publishes`, or with `publishes` but no usable `types`)
  //     surface as themselves rather than as a downstream TS2307. Empty outside a workspace, which
  //     is the compatibility hinge: every existing plugin builds exactly as it did. ---
  const declaredDepNames = [
    ...Object.keys(s2.pluginDependencies ?? {}),
    ...Object.keys(s2.optionalPluginDependencies ?? {}),
  ];
  const siblingContracts = resolveSiblingContracts(absDir, declaredDepNames);
  for (const dep of siblingContracts.shadowedCopies) console.warn(shadowedCopyWarning(absDir, dep));

  // --- Typecheck gate (Slice 5E.1): full strict against the shipped engine .d.ts. No .s2sp on
  //     error. Runs FIRST now: the program it builds feeds the publishes/use derivation (B1)
  //     and the residual-rule checks (B2). ---
  const tc = typecheckPlugin(absDir, packagesDir !== undefined ? { packagesDir } : undefined);
  if (!tc.ok) {
    throw new Error(`typecheck failed (${tc.diagnostics.length} error(s)):\n${formatDiagnostics(tc.diagnostics)}`);
  }
  const scan = scanPluginProgram(tc.program!, absDir);

  // --- Residual-rule gate (B2): the checks in ./checks, over the gate's own program, AFTER tsc
  //     (spec §5.3). Any finding aborts the build — no .s2sp.
  const lint = runGateChecks(absDir, tc.program!);
  if (!lint.ok) {
    throw new Error(`lint failed (${lint.errorCount} error(s)):\n${lint.output}`);
  }

  // --- publishes: reconciliation IS generation (north-star §5.2). The name-set comes from code;
  //     "self" is auto-derived; an authored block must agree exactly; dynamic names are refused. ---
  if (scan.dynamicPublishSites.length > 0) {
    throw new Error(
      `ctx.publish name must be a string literal (the manifest publishes block is derived from code):\n  ` +
        scan.dynamicPublishSites.join("\n  "),
    );
  }
  let effectivePublishes = s2.publishes;
  if (!hasPublishes(effectivePublishes)) {
    if (scan.publishNames.length === 1 && scan.publishNames[0] === pkg.name) {
      effectivePublishes = "self"; // generated: code publishes exactly this package's own contract
    } else if (scan.publishNames.length > 0) {
      throw new Error(
        `code publishes ${JSON.stringify(scan.publishNames)} but s2script.publishes is missing — ` +
          `a contract named differently from the package needs an authored entry with a concrete version`,
      );
    }
  } else {
    const authoredNames = Object.keys(expandPublishes(effectivePublishes, pkg.name, pkg.version)).sort();
    const codeNames = [...scan.publishNames].sort();
    if (JSON.stringify(authoredNames) !== JSON.stringify(codeNames)) {
      throw new Error(
        `publishes drift: package.json declares ${JSON.stringify(authoredNames)} but the code's ` +
          `ctx.publish calls are ${JSON.stringify(codeNames)} — fix whichever is wrong (the manifest ` +
          `is generated from code; the loader re-verifies at Active)`,
      );
    }
  }

  // --- publishes ⇒ types gate + hash (unchanged mechanics, now fed the EFFECTIVE block). ---
  const gate = assertPublishesTypes({ ...pkg, s2script: { ...s2, publishes: effectivePublishes as never } }, absDir);
  if (!gate.ok) {
    throw new Error(`publish gate failed: ${gate.error}`);
  }
  const derivedPublishes = derivePublishes(
    effectivePublishes as never, pkg.name, pkg.version, gate.typesPath,
  );

  // --- Dependency advisories (lint-grade, WARN not error — spec §5.2 table, last row). ---
  const pluginDependencies = s2.pluginDependencies ?? {};
  const optionalPluginDependencies = s2.optionalPluginDependencies ?? {};
  const declaredDeps = new Set([
    ...Object.keys(pluginDependencies),
    ...Object.keys(optionalPluginDependencies),
  ]);
  // use()/tryUse of an undeclared name throws at load. Imports of a non-dep are bundled (libraries,
  // workspace siblings) and are not this warning — producer-as-import still has to be declared to
  // be esbuild-external, which is the other row below.
  for (const used of scan.useNames) {
    if (!declaredDeps.has(used)) {
      console.warn(
        `WARN: use()/tryUse(${JSON.stringify(used)}) is not declared under s2script.pluginDependencies/` +
          `optionalPluginDependencies — it will throw at runtime`,
      );
    }
  }
  const referenced = new Set([...scan.useNames, ...scan.importNames]);
  for (const dep of declaredDeps) {
    if (!referenced.has(dep)) {
      console.warn(
        `WARN: dependency ${JSON.stringify(dep)} is declared but never ctx.use()d or imported`,
      );
    }
  }
  for (const ext of Object.keys(extensions)) {
    if (!scan.importNames.includes(ext)) {
      console.warn(
        `WARN: extension ${JSON.stringify(ext)} is declared but never imported — the plugin still ` +
          `refuses to load on a server without it`,
      );
    }
  }

  const { name, version } = pkg;
  // --- apiVersion is DERIVED at build (north-star §5.2, locked decision #6). The SDK stamps the
  // host major it types; an authored s2script.apiVersion is vestigial and ignored (warn so authors
  // delete it). The loader's major gate stays as the runtime backstop for stale .s2sp files.
  if (s2.apiVersion !== undefined) {
    console.warn(
      `WARN: ${pkgPath}: s2script.apiVersion is ignored — s2s build derives apiVersion from the ` +
        `SDK (stamping ${JSON.stringify(STAMPED_API_VERSION)}). Remove the field.`,
    );
  }
  const apiVersion = STAMPED_API_VERSION;

  // Every builtin package + every inter-plugin dependency name is esbuild-external (resolved at
  // runtime by core, never bundled).
  const external = Array.from(new Set([
    "@s2script/*",
    ...Object.keys(pluginDependencies),
    ...Object.keys(optionalPluginDependencies),
    ...Object.keys(extensions),
  ]));

  // Entry point: s2script.main takes precedence, then package.main.
  const entryRelative = s2.main ?? pkg.main;
  if (!entryRelative) {
    throw new Error(
      `buildPlugin: no entry point found in ${pkgPath} (set s2script.main or main)`
    );
  }
  const entryPoint = join(absDir, entryRelative);

  // --- Bundle with esbuild ---
  const result = await esbuild.build({
    entryPoints: [entryPoint],
    bundle: true,
    platform: "neutral",
    format: "cjs",
    external,
    ...pluginEsbuildOptions(absDir),
    // platform:"neutral" defaults mainFields to EMPTY, so a workspace-sibling package that
    // declares `main` (rather than `exports`) fails to resolve with an undiagnosable error.
    // Set it explicitly so a monorepo plugin bundles whichever field the author wrote.
    mainFields: ["module", "main"],
    write: false,
    // NODE_PATH semantics: `@edge/base64` resolves to .s2script/libs/@edge/base64 with no
    // per-package alias and no change to `external`. Libraries are BUNDLED IN by design.
    nodePaths: [librariesRoot(absDir)],
    // A WORKSPACE-sibling library (librariesResolved.siblingDirs) is not vendored under a
    // directory named for its package, so nodePaths alone cannot find it — alias each declared
    // name straight at the sibling's own directory instead, same "bundle the real source, no
    // copy" reasoning `resolveSiblingContracts` applies to contracts. Empty outside a workspace.
    alias: librariesResolved.siblingDirs,
  });

  const pluginJs = result.outputFiles[0].text;

  // --- Derive manifest (keys must match loader::Manifest serde fields) ---
  // loader.rs: id (String), version (String), api_version (#[serde(rename="apiVersion")] String)
  const manifest: Record<string, unknown> = {
    id: name,
    version,
    apiVersion,           // <-- MUST be "apiVersion" to match #[serde(rename = "apiVersion")]
    pluginDependencies,
    optionalPluginDependencies,
  };
  // What `sm plugins list` / `sm plugins info` print beside the id, from npm's own fields. The
  // loader treats every one as optional, so an older runtime ignores them and an older .s2sp
  // simply lists without them.
  Object.assign(manifest, pluginInfo(pkg));
  // publishes.ts owns the grammar; the block was derived + validated up front (fail fast).
  if (Object.keys(derivedPublishes).length > 0) {
    manifest.publishes = derivedPublishes;
  }
  if (s2.interfaceProtocol === 2) {
    manifest.interfaceProtocol = 2;
    const imports: Record<string, unknown> = Object.create(null);
    for (const [name, contract] of Object.entries(tc.interfaceContracts ?? {})) {
      if (derivedPublishes[name]) Object.assign(derivedPublishes[name], { contract });
      if (declaredDeps.has(name)) imports[name] = contract;
    }
    manifest.interfaceContracts = imports;
  }
  if (config !== undefined) manifest.config = config;
  if (Object.keys(extensions).length > 0) manifest.extensions = extensions;
  // What the package reaches into the engine with travels with it, derived from the gamedata, so
  // `s2s inspect` and the registry can show it. Informational: nothing on the server gates on it.
  const gamedataPermissions = [
    ...(gamedata?.calls && Object.keys(gamedata.calls).length ? ['engine:calls'] : []),
    ...(gamedata?.hooks && Object.keys(gamedata.hooks).length ? ['engine:hooks'] : []),
  ];
  const effectivePermissions = [
    ...new Set([...permissions, ...gamedataPermissions, ...(derivedFunctions?.permissions ?? [])]),
  ].sort();
  if (effectivePermissions.length > 0) manifest.permissions = effectivePermissions;
  if (derivedFunctions) manifest.engineFunctions = derivedFunctions.summary;

  // --- compiledAgainst (B1): hash every contract this consumer typechecked against. The loader
  // compares these to the producer's published typesSha256 at load (fail-fast) and per-call
  // (late-producer backstop).
  //
  // A workspace sibling (§5.3) hashes the PRODUCER'S OWN `types` file, not a copy of it — no copy
  // is made anywhere. That is what makes the loader's drift check pass for structural reasons
  // rather than by luck: the producer hashes that same path for its own `publishes` block, so the
  // two sha256s are equal by construction. Everything else keeps the verified-copy path exactly.
  const compiledAgainst: Record<string, string> = Object.create(null);
  for (const dep of [
    ...Object.keys(pluginDependencies),
    ...Object.keys(optionalPluginDependencies),
  ]) {
    const sibling = siblingContracts.siblings.get(dep);
    if (sibling !== undefined) {
      compiledAgainst[dep] = hashContract(sibling.typesPath);
      continue;
    }
    const contractPath = localContractPath(absDir, dep);
    if (contractPath !== null) compiledAgainst[dep] = hashContract(contractPath);
  }
  if (Object.keys(compiledAgainst).length > 0) manifest.compiledAgainst = compiledAgainst;

  // --- Zip manifest.json + plugin.js ---
  const zipFiles: Record<string, Uint8Array> = {
    "manifest.json": Buffer.from(JSON.stringify(manifest, null, 2)),
    "plugin.js": Buffer.from(pluginJs),
  };

  // --- The plugin's own gamedata rides along as its own member. read_s2sp reads manifest.json/
  // plugin.js by_name and ignores every other member, so an older runtime simply ignores it.
  if (gamedata) zipFiles["gamedata.json"] = Buffer.from(JSON.stringify(gamedata, null, 2));
  if (engineFunctions) zipFiles['engine-functions.json'] = Buffer.from(engineFunctionsArchive(engineFunctions));

  // --- Embedded verified copy (spec §4.5): redundant, hash-checked, NEVER authoritative.
  // core's read_s2sp reads manifest.json/plugin.js by_name and ignores every other member,
  // so this needs no loader change and can be dropped without breaking anyone.
  if (gate.typesPath !== null && Object.keys(derivedPublishes).length > 0) {
    const contract = readFileSync(gate.typesPath);
    for (const iface of Object.keys(derivedPublishes)) {
      const safe = iface.replace(/[^a-zA-Z0-9._-]/g, "_");
      zipFiles[`types/${safe}.d.ts`] = contract;
    }
  }

  // --- Write to dir/dist/<sanitized-id>.s2sp ---
  const sanitizedId = name.replace(/[^a-zA-Z0-9._-]/g, "_");
  const outDir = join(absDir, "dist");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${sanitizedId}.s2sp`);
  // fflate emits standard DEFLATE members; core's read_s2sp (zip crate, deflate feature) reads them.
  writeFileSync(outPath, zipSync(zipFiles));

  return outPath;
}

/** Build whichever kind of package `dir` holds. The CLI's single entry point. */
export async function buildPackage(dir: string, packagesDir?: string): Promise<string> {
  const pkg = JSON.parse(readFileSync(join(resolve(dir), "package.json"), "utf8"));
  return packageKind(pkg) === "library" ? buildLibrary(dir, packagesDir) : buildPlugin(dir, packagesDir);
}
