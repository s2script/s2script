/**
 * The ONE recommended oxlint rule list for s2script TypeScript — plugins, libraries, and this
 * repo's own packages. `s2s create` and `s2s create --workspace` write it into a scaffold's
 * `.oxlintrc.json` (create/create.ts, create/workspace.ts), and the repo's own lint config is
 * built from the same export, so the repo lints itself with exactly what it recommends and the
 * two can never drift.
 *
 * oxlint is an editor + CI lint. It is NOT part of `s2s build`: the build's own safety rules are
 * the gate checks in `checks/`, which need nothing installed beyond the SDK. So nothing in the
 * SDK's runtime imports oxlint — this module is plain data plus two formatters.
 */

/** The oxlint a scaffold installs. Exact, not a range: oxlint adds default-on rules in minor
 *  releases, so a floating version would turn a green project red without any change of its own. */
export const OXLINT_VERSION = "1.98.0";

/** The type-aware backend (`options.typeAware`). oxlint finds it by package name; without it the
 *  three promise rules below cannot run. Exact for the same reason as `OXLINT_VERSION`. */
export const OXLINT_TSGOLINT_VERSION = "7.1.2000";

export type OxlintSeverity = "off" | "warn" | "error";

/**
 * The recommended rules, on top of oxlint's default `correctness` category.
 *
 * Errors: the promise rules are the ones that matter on a game server — a dropped promise is a
 * rejection nobody sees, and a promise handed to something that expects `void` runs after the
 * caller has moved on. `no-unused-vars` is an error because an unused import or binding in a
 * plugin is nearly always a leftover of a half-finished change.
 *
 * Off: default-on rules that are wrong for this code. `unbound-method` fires on the SDK's
 * namespace-object APIs, which do not use `this`; `no-new-array` and `no-useless-spread` are
 * style calls about code that is correct; `no-control-regex` flags the control-character
 * patterns that stripping chat colour codes legitimately needs.
 */
export const RECOMMENDED_OXLINT_RULES: Readonly<Record<string, OxlintSeverity>> = Object.freeze({
  "typescript/no-floating-promises": "error",
  "typescript/no-misused-promises": "error",
  "typescript/await-thenable": "error",
  "no-unused-vars": "error",
  "typescript/unbound-method": "off",
  "unicorn/no-new-array": "off",
  "unicorn/no-useless-spread": "off",
  "no-control-regex": "off",
});

/** Where `no-unused-vars` is switched off: test files routinely keep a binding for its side
 *  effect or as documentation of a fixture's shape. Every other rule still applies to them. */
export const RECOMMENDED_OXLINT_TEST_FILES: readonly string[] = Object.freeze([
  "**/test/**",
  "**/tests/**",
  "**/*.test.*",
  "**/*.spec.*",
]);

/** Dependencies, build output and the build's generated declarations — never hand-written,
 *  never linted. `node_modules/` is listed because oxlint only skips it through a `.gitignore`,
 *  and a project without one would otherwise lint every installed package. */
export const RECOMMENDED_OXLINT_IGNORES: readonly string[] = Object.freeze([
  "node_modules/",
  "dist/",
  ".s2script/",
]);

export interface OxlintConfig {
  $schema: string;
  options: { typeAware: boolean };
  rules: Record<string, OxlintSeverity>;
  overrides: { files: string[]; rules: Record<string, OxlintSeverity> }[];
  ignorePatterns: string[];
}

export interface RecommendedOxlintOptions {
  /** Extra ignore patterns appended to `RECOMMENDED_OXLINT_IGNORES` (resolved by oxlint relative
   *  to the config file). */
  ignorePatterns?: readonly string[];
  /** Path to oxlint's JSON schema, relative to the config file. Defaults to the copy an install
   *  puts beside a project-root config. */
  schema?: string;
}

/** The recommended config as a plain object — a fresh copy each call, safe to extend. */
export function recommendedOxlintConfig(opts: RecommendedOxlintOptions = {}): OxlintConfig {
  return {
    $schema: opts.schema ?? "./node_modules/oxlint/configuration_schema.json",
    options: { typeAware: true },
    rules: { ...RECOMMENDED_OXLINT_RULES },
    overrides: [{ files: [...RECOMMENDED_OXLINT_TEST_FILES], rules: { "no-unused-vars": "off" } }],
    ignorePatterns: [...RECOMMENDED_OXLINT_IGNORES, ...(opts.ignorePatterns ?? [])],
  };
}

/** The recommended config as the text of an `.oxlintrc.json`. */
export function oxlintrcJson(opts: RecommendedOxlintOptions = {}): string {
  return JSON.stringify(recommendedOxlintConfig(opts), null, 2) + "\n";
}

/** The devDependencies a project needs to run the recommended config. */
export function oxlintDevDeps(): Record<string, string> {
  return { oxlint: OXLINT_VERSION, "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION };
}
