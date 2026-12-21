// The repo lints itself with the SDK's recommended oxlint config. The root .oxlintrc.json is a
// checked-in file (oxlint and editors read it directly), so this test is what keeps it from
// drifting from the one rule list in src/lint/oxlint-recommended.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { recommendedOxlintConfig } from "../src/lint/oxlint-recommended.ts";
import { ROOT_OXLINTRC, REPO_OXLINT_IGNORES, rootOxlintrc } from "../../../scripts/sync-oxlintrc.mjs";

test("the root .oxlintrc.json is the SDK's recommended config", () => {
  assert.equal(
    readFileSync(ROOT_OXLINTRC, "utf8"),
    rootOxlintrc(),
    "run: node --experimental-strip-types scripts/sync-oxlintrc.mjs"
  );
});

test("the root config changes nothing but the ignore list", () => {
  const root = JSON.parse(readFileSync(ROOT_OXLINTRC, "utf8"));
  const recommended = recommendedOxlintConfig();
  assert.deepEqual(root.rules, recommended.rules);
  assert.deepEqual(root.overrides, recommended.overrides);
  assert.deepEqual(root.options, recommended.options);
  assert.deepEqual(root.ignorePatterns, [...recommended.ignorePatterns, ...REPO_OXLINT_IGNORES]);
});
