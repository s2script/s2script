// The residual-rule gate checks (src/checks/). The first three groups are the rule cases the
// ESLint rules were tested with, run unchanged against the checks; the rest cover what the checks
// add (contract-typed handles, the free `publish`/`use` functions, nullable handles).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { ModuleKind, ModuleResolutionKind, ScriptTarget, flattenDiagnosticMessage } from "typescript/sync";
import { tsApi } from "../src/tsapi.ts";
import { runGateChecks, formatCheckDiagnostics, GATE_CHECKS } from "../src/checks/index.ts";
import { noFloatingPromiseInFactory } from "../src/checks/no-floating-promise-in-factory.ts";
import { noBigintInInterfacePayloads } from "../src/checks/no-bigint-in-interface-payloads.ts";
import { noAwaitInRawView } from "../src/checks/no-await-in-raw-view.ts";

const here = dirname(fileURLToPath(import.meta.url));
const stubs = join(here, "fixtures", "checks", "s2sdk-stubs.d.ts");
const sdkDir = join(here, "..");

const temps = [];
after(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const OPTIONS = {
  strict: true,
  noEmit: true,
  module: ModuleKind.ESNext,
  moduleResolution: ModuleResolutionKind.Bundler,
  target: ScriptTarget.ES2020,
  lib: ["es2020"],
  types: [],
  skipLibCheck: true,
};

function createProgram(rootFiles, compilerOptions) {
  return tsApi().createSnapshot({ createPrograms: [{ rootFiles, compilerOptions }] }).operation
    .createdPrograms[0];
}

/**
 * Run `checks` over `code`. `sdk: "stubs"` resolves `@s2script/sdk/*` to the small ambient stubs
 * the old rule tests used (they still model the `plugin((ctx) => ...)` factory); `sdk: "real"`
 * resolves to the SDK's shipped `.d.ts`, so a check is proven against the types plugins get.
 */
function run(code, checks, { sdk = "stubs", typeClean = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "s2-checks-"));
  temps.push(dir);
  const file = join(dir, "file.ts");
  writeFileSync(file, code);
  const program =
    sdk === "stubs"
      ? createProgram([file, stubs], OPTIONS)
      : createProgram([file, join(sdkDir, "globals.d.ts")], {
          ...OPTIONS,
          paths: { "@s2script/sdk": [join(sdkDir, "index.d.ts")], "@s2script/sdk/*": [join(sdkDir, "*.d.ts")] },
        });
  if (typeClean) {
    const errors = [
      ...program.getSyntacticDiagnostics(),
      ...program.getSemanticDiagnostics(),
      ...program.getGlobalDiagnostics(),
    ].map((d) => flattenDiagnosticMessage(d, "\n"));
    assert.deepEqual(errors, [], "the case must typecheck — the finding is check-only");
  }
  return runGateChecks(dir, program, checks);
}

/** Each case: [label, code, expected finding count]. */
function cases(name, check, list, opts) {
  for (const [label, code, expected] of list) {
    test(`${name}: ${label}`, () => {
      const r = run(code, [check], opts);
      assert.equal(r.errorCount, expected, r.output);
      assert.equal(r.ok, expected === 0);
      for (const d of r.diagnostics) assert.equal(d.rule, `s2script/${name}`);
    });
  }
}

// ---------------------------------------------------------------------------
// The old rule cases
// ---------------------------------------------------------------------------

cases("no-floating-promise-in-factory", noFloatingPromiseInFactory, [
  [
    "awaited — the load window covers it",
    `import { plugin } from "@s2script/sdk/plugin";
     import { Database } from "@s2script/sdk/db";
     export default plugin(async (ctx) => {
       const db = await Database.open("prefs");
       ctx.events.on("round_start", () => { void db.query("x"); });
     });`,
    0,
  ],
  [
    "explicit void — the author opted out, visibly",
    `import { plugin } from "@s2script/sdk/plugin";
     import { Database } from "@s2script/sdk/db";
     export default plugin((ctx) => {
       void Database.open("prefs");
       ctx.events.on("round_start", () => {});
     });`,
    0,
  ],
  [
    "a floating promise inside a HANDLER is not this check's business",
    `import { plugin } from "@s2script/sdk/plugin";
     import { Database } from "@s2script/sdk/db";
     export default plugin((ctx) => {
       ctx.events.on("round_start", () => { Database.open("prefs"); });
     });`,
    0,
  ],
  [
    "OnPluginStart — awaited",
    `import { Database } from "@s2script/sdk/db";
     export async function OnPluginStart(): Promise<void> {
       const db = await Database.open("prefs");
       void db;
     }`,
    0,
  ],
  [
    "discarded promise in an async factory",
    `import { plugin } from "@s2script/sdk/plugin";
     import { Database } from "@s2script/sdk/db";
     export default plugin(async (ctx) => {
       Database.open("prefs");
       ctx.events.on("round_start", () => {});
     });`,
    1,
  ],
  [
    ".then() chains are still thenables when discarded as a statement",
    `import { plugin } from "@s2script/sdk/plugin";
     import { Database } from "@s2script/sdk/db";
     export default plugin((ctx) => {
       Database.open("prefs").then((db) => db.query("x"));
       ctx.events.on("round_start", () => {});
     });`,
    1,
  ],
  [
    "discarded promise in OnPluginStart",
    `import { Database } from "@s2script/sdk/db";
     export async function OnPluginStart(): Promise<void> {
       Database.open("prefs");
     }`,
    1,
  ],
]);

cases("no-await-in-raw-view", noAwaitInRawView, [
  [
    "synchronous handler use — the only sound pattern",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       ctx.clients.onRunCmd((view) => {
         if (view.forwardMove > 0) return 1;
       });
     });`,
    0,
  ],
  [
    "copy-then-async: plain values may cross awaits freely",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       ctx.clients.onRunCmd((view) => {
         const buttons = String(view.buttons);
         void (async () => { await Promise.resolve(); console.log(buttons); })();
       });
     });`,
    0,
  ],
  [
    "the view itself dragged into async code — dead after the tick",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       ctx.clients.onRunCmd((view) => {
         void (async () => { await Promise.resolve(); console.log(view.forwardMove); })();
       });
     });`,
    1,
  ],
  [
    // LOCKED at 2 findings: the UserCmdView-typed identifier appears twice inside the async fn —
    // the param binding `v` (the identifier itself types as UserCmdView) and the `v.forwardMove`
    // read. Both are genuine raw-view-in-async sites; do NOT loosen to shrink this.
    "async helper PARAMETER typed as the raw view",
    `import { plugin } from "@s2script/sdk/plugin";
     import type { UserCmdView } from "@s2script/sdk/usercmd";
     async function log(v: UserCmdView): Promise<void> {
       await Promise.resolve();
       console.log(v.forwardMove);
     }
     export default plugin((ctx) => {
       ctx.clients.onRunCmd((view) => { void log(view); });
     });`,
    2,
  ],
]);

cases("no-bigint-in-interface-payloads", noBigintInInterfacePayloads, [
  [
    "decimal-string carry — THE documented idiom for 64-bit",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       const h = ctx.publish("@demo/prod", { kills: () => 3 });
       ctx.clients.onRunCmd((view) => {
         h.emit("buttons", { mask: String(view.buttons) });
       });
     });`,
    0,
  ],
  [
    "plain-number payloads through an InterfaceHandle",
    `import { plugin } from "@s2script/sdk/plugin";
     interface Api { setScore(v: { score: number }): void; }
     export default plugin((ctx) => {
       const api = ctx.use<Api>("@demo/api");
       api.setScore({ score: 12 });
     });`,
    0,
  ],
  [
    "(a) emit payload carrying a bigint property (the usercmd buttons trap)",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       const h = ctx.publish("@demo/prod", { kills: () => 3 });
       ctx.clients.onRunCmd((view) => {
         h.emit("buttons", { mask: view.buttons });
       });
     });`,
    1,
  ],
  [
    "(b) InterfaceHandle method arg with a bigint literal",
    `import { plugin } from "@s2script/sdk/plugin";
     interface Api { setMask(v: unknown): void; }
     export default plugin((ctx) => {
       const api = ctx.use<Api>("@demo/api");
       api.setMask({ mask: 1n });
     });`,
    1,
  ],
  [
    "(c) producer impl method RETURNING bigint — drops the consumer's whole call result",
    `import { plugin } from "@s2script/sdk/plugin";
     export default plugin((ctx) => {
       ctx.publish("@demo/prod", { mask: () => 1n });
     });`,
    1,
  ],
  [
    "a handle from tryUse() is still a handle once narrowed or optional-chained",
    `import { plugin } from "@s2script/sdk/plugin";
     interface Api { setMask(v: unknown): void; }
     export default plugin((ctx) => {
       const api = ctx.tryUse<Api>("@demo/api");
       api?.setMask({ mask: 1n });
       if (api !== null) api.setMask([2n]);
     });`,
    2,
  ],
]);

// ---------------------------------------------------------------------------
// Against the SDK's shipped types
// ---------------------------------------------------------------------------

const REAL = { sdk: "real", typeClean: true };

/** A contract whose payloads are loose enough that a bigint typechecks. */
const CONTRACT = `
  import type { Notification, Hook, TypedPublishHandle, TypedInterfaceHandle } from "@s2script/sdk/interfaces";
  interface Contract {
    methods: { setMask(v: unknown): void; score(): number };
    forwards: { Changed: Notification<{ mask: unknown }>; CanChange: Hook<{ mask: unknown }> };
  }
  declare const pub: TypedPublishHandle<Contract>;
  declare const api: TypedInterfaceHandle<Contract>;
  declare const maybeApi: TypedInterfaceHandle<Contract> | null;
`;

cases(
  "no-bigint-in-interface-payloads",
  noBigintInInterfacePayloads,
  [
    ["TypedPublishHandle.emit with a bigint payload", `${CONTRACT} pub.emit("Changed", { mask: 1n });`, 1],
    ["TypedPublishHandle.dispatch with a bigint payload", `${CONTRACT} pub.dispatch("CanChange", { mask: [1n] });`, 1],
    ["TypedPublishHandle.emit with a string payload", `${CONTRACT} pub.emit("Changed", { mask: "1" });`, 0],
    ["TypedInterfaceHandle method with a bigint argument", `${CONTRACT} api.setMask(1n);`, 1],
    ["TypedInterfaceHandle method through a nullable handle", `${CONTRACT} maybeApi?.setMask({ mask: 1n });`, 1],
    ["TypedInterfaceHandle method with plain arguments", `${CONTRACT} api.setMask({ mask: 3 }); api.score();`, 0],
    [
      "TypedInterfaceHandle.on takes a local handler, not a payload",
      `${CONTRACT} api.on("Changed", (p) => { console.log(p.mask === 1n); });`,
      0,
    ],
    [
      "the free use() function returns a checked handle",
      `import { use } from "@s2script/sdk/plugin";
       interface Api { setMask(v: unknown): void; }
       export function OnPluginStart(): void {
         const api = use<Api>("@demo/api");
         api.setMask({ mask: 1n });
       }`,
      1,
    ],
    [
      "the free publish() function: impl returning bigint, then a bigint emit",
      `import { publish } from "@s2script/sdk/plugin";
       export function OnPluginStart(): void {
         const h = publish("@demo/prod", { mask: () => 1n, name: () => "x" });
         h.emit("changed", { mask: 2n });
       }`,
      2,
    ],
    [
      "a renamed publish import is still a publish",
      `import { publish as expose } from "@s2script/sdk/plugin";
       export function OnPluginStart(): void { expose("@demo/prod", { mask: () => 1n }); }`,
      1,
    ],
    [
      "a local alias of a handle type is still a handle",
      `${CONTRACT}
       type Api = TypedInterfaceHandle<Contract>;
       type Pub = TypedPublishHandle<Contract>;
       declare const a: Api; declare const p: Pub;
       a.setMask(1n); p.emit("Changed", { mask: 1n });`,
      2,
    ],
    [
      "an interface-handle method is checked as a method even when it returns a publish handle",
      `import { use } from "@s2script/sdk/plugin";
       import type { PublishHandle } from "@s2script/sdk/interfaces";
       interface Api { open(mask: unknown): PublishHandle; }
       export function OnPluginStart(): void { void use<Api>("@demo/api").open(1n); }`,
      1,
    ],
    [
      "an unrelated function that happens to be called publish is left alone",
      `function publish(name: string, impl: { mask(): bigint }): void { void name; void impl; }
       publish("x", { mask: () => 1n });`,
      0,
    ],
  ],
  REAL,
);

cases(
  "no-await-in-raw-view",
  noAwaitInRawView,
  [
    [
      "the real UserCmdView inside an async callback",
      `import { hook } from "@s2script/sdk/plugin";
       import type { UserCmdView } from "@s2script/sdk/usercmd";
       declare function onCmd(h: (view: UserCmdView) => void): void;
       void hook;
       onCmd((view) => {
         void (async () => { await Promise.resolve(); console.log(view.forwardMove); })();
       });`,
      1,
    ],
    [
      "an async METHOD is an async function too",
      `import type { UserCmdView } from "@s2script/sdk/usercmd";
       export class Recorder {
         async save(view: UserCmdView): Promise<void> { await Promise.resolve(); console.log(view.forwardMove); }
       }`,
      2,
    ],
  ],
  REAL,
);

cases(
  "no-floating-promise-in-factory",
  noFloatingPromiseInFactory,
  [
    [
      "an arrow-function OnPluginStart is a load window; assignments and nested functions are not findings",
      `import { Database } from "@s2script/sdk/db";
       let pending: Promise<unknown> | null = null;
       export const OnPluginStart = async (): Promise<void> => {
         pending = Database.open("a");
         (Database.open("b"));
         const later = (): void => { Database.open("c"); };
         void later; void pending;
       };`,
      1,
    ],
    [
      "a DEFAULT-exported OnPluginStart is not the export the loader calls",
      `import { Database } from "@s2script/sdk/db";
       export default function OnPluginStart(): void { Database.open("a"); }`,
      0,
    ],
    [
      "a helper that is not the load window is not checked",
      `import { Database } from "@s2script/sdk/db";
       export function warm(): void { Database.open("a"); }`,
      0,
    ],
  ],
  REAL,
);

// ---------------------------------------------------------------------------
// The runner
// ---------------------------------------------------------------------------

test("diagnostics carry the rule name, the old message text and a 1-based position", () => {
  const r = run(
    `import { Database } from "@s2script/sdk/db";\nexport async function OnPluginStart(): Promise<void> {\n  Database.open("prefs");\n}\n`,
    GATE_CHECKS,
    REAL,
  );
  assert.equal(r.errorCount, 1);
  const [d] = r.diagnostics;
  assert.equal(d.rule, "s2script/no-floating-promise-in-factory");
  assert.equal(d.line, 3);
  assert.equal(d.col, 3);
  assert.match(d.message, /^floating promise in OnPluginStart: the load window closes when it settles/);
  assert.equal(r.output, `file.ts:3:3 - error s2script/no-floating-promise-in-factory: ${d.message}`);
  assert.equal(formatCheckDiagnostics(r.diagnostics), `${d.file}:3:3 - error ${d.rule}: ${d.message}`);
});

test("only the plugin's own sources are checked — never a file outside its directory", () => {
  const dir = mkdtempSync(join(tmpdir(), "s2-checks-scope-"));
  temps.push(dir);
  const other = mkdtempSync(join(tmpdir(), "s2-checks-other-"));
  temps.push(other);
  const bad = `import { Database } from "@s2script/sdk/db";\nexport function OnPluginStart(): void { Database.open("x"); }\n`;
  writeFileSync(join(other, "lib.ts"), bad);
  writeFileSync(join(dir, "file.ts"), `export * from ${JSON.stringify(join(other, "lib.ts"))};\n`);
  const program = createProgram([join(dir, "file.ts"), stubs], OPTIONS);
  assert.equal(runGateChecks(dir, program).errorCount, 0);
  assert.equal(runGateChecks(other, program).errorCount, 1);
});

test("src/dist is plugin source; the top-level dist and dot-directories are not", () => {
  const dir = mkdtempSync(join(tmpdir(), "s2-checks-dirs-"));
  temps.push(dir);
  const bad = `import { Database } from "@s2script/sdk/db";\nexport function OnPluginStart(): void { Database.open("x"); }\n`;
  const files = ["src/dist/a.ts", "dist/b.ts", ".s2script/c.ts"].map((rel) => {
    const file = join(dir, rel);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, bad);
    return file;
  });
  const r = runGateChecks(dir, createProgram([...files, stubs], OPTIONS));
  assert.deepEqual(r.diagnostics.map((d) => d.file), [files[0]]);
});
