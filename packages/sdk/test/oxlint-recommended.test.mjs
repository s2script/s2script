// The SDK's one recommended oxlint rule list (src/lint/oxlint-recommended.ts): what `s2s create`
// scaffolds into `.oxlintrc.json` and what the repo's own TypeScript lint is built from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  OXLINT_VERSION,
  OXLINT_TSGOLINT_VERSION,
  RECOMMENDED_OXLINT_RULES,
  RECOMMENDED_OXLINT_TEST_FILES,
  recommendedOxlintConfig,
  oxlintrcJson,
  oxlintDevDeps,
} from "../src/lint/oxlint-recommended.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("the recommended rules: promise rules and unused vars are errors, four noisy defaults are off", () => {
  assert.deepEqual(RECOMMENDED_OXLINT_RULES, {
    "typescript/no-floating-promises": "error",
    "typescript/no-misused-promises": "error",
    "typescript/await-thenable": "error",
    "no-unused-vars": "error",
    "typescript/unbound-method": "off",
    "unicorn/no-new-array": "off",
    "unicorn/no-useless-spread": "off",
    "no-control-regex": "off",
  });
});

test("the config is type-aware and relaxes ONLY no-unused-vars in tests", () => {
  const cfg = recommendedOxlintConfig();
  // The three promise rules need type information; without this they silently do not run.
  assert.deepEqual(cfg.options, { typeAware: true });
  assert.deepEqual(cfg.overrides, [
    { files: [...RECOMMENDED_OXLINT_TEST_FILES], rules: { "no-unused-vars": "off" } },
  ]);
  assert.deepEqual(cfg.ignorePatterns, ["node_modules/", "dist/", ".s2script/"]);
});

test("recommendedOxlintConfig returns a fresh copy and appends extra ignores", () => {
  const a = recommendedOxlintConfig({ ignorePatterns: ["third_party/"], schema: "./x.json" });
  assert.deepEqual(a.ignorePatterns, ["node_modules/", "dist/", ".s2script/", "third_party/"]);
  assert.equal(a.$schema, "./x.json");
  a.rules["no-unused-vars"] = "off";
  a.overrides[0].files.push("nope");
  assert.equal(recommendedOxlintConfig().rules["no-unused-vars"], "error");
  assert.deepEqual(recommendedOxlintConfig().overrides[0].files, [...RECOMMENDED_OXLINT_TEST_FILES]);
});

test("oxlintrcJson is the same config as JSON text", () => {
  const text = oxlintrcJson();
  assert.ok(text.endsWith("\n"));
  assert.deepEqual(JSON.parse(text), recommendedOxlintConfig());
});

test("a scaffold installs the same oxlint this repo lints with", () => {
  // One pin, two places: a scaffold on a different oxlint than the repo's own would see
  // different default rules from the ones the recommended list was tuned against.
  const rootPkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
  assert.equal(rootPkg.devDependencies.oxlint, OXLINT_VERSION);
  assert.deepEqual(oxlintDevDeps(), {
    oxlint: OXLINT_VERSION,
    "oxlint-tsgolint": OXLINT_TSGOLINT_VERSION,
  });
});
