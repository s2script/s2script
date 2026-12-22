import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { buildPlugin } from "../src/build.ts";
import { typecheckPlugin } from "../src/typecheck/typecheck.ts";
import { runGateChecks } from "../src/checks/index.ts";

const here = dirname(fileURLToPath(import.meta.url));
const packagesDir = join(here, "..", "..");
const fx = (n) => join(here, "fixtures", n);

test("the gate checks flag a floating promise in OnPluginStart against the REAL sdk .d.ts (no stub drift)", () => {
  const dir = fx("lint-violation");
  const tc = typecheckPlugin(dir, { packagesDir });
  assert.ok(tc.ok, "fixture must typecheck — the violation is check-only");
  const r = runGateChecks(dir, tc.program);
  assert.equal(r.ok, false);
  assert.match(r.output, /^src\/plugin\.ts:4:3 - error s2script\/no-floating-promise-in-factory: /);
});

test("s2s build refuses a lint violation (no .s2sp), passes a clean plugin", async () => {
  await assert.rejects(
    () => buildPlugin(fx("lint-violation"), packagesDir),
    /lint failed[\s\S]*no-floating-promise-in-factory/,
  );
  // The hello fixture is clean: build (which runs the checks) must still succeed.
  const out = await buildPlugin(fx("hello"), packagesDir);
  assert.ok(out.endsWith(".s2sp"));
});
