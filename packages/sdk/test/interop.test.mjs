import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  mkdtempSync,
  cpSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { typecheckPlugin } from "../src/typecheck/typecheck.ts";
import { buildPlugin } from "../src/build.ts";
import { unzipSync, strFromU8 } from "fflate";
const fixtures = fileURLToPath(new URL("./fixtures/interop/", import.meta.url));
const packages = fileURLToPath(new URL("../../", import.meta.url));
function copy(kind) {
  const dir = mkdtempSync(join(tmpdir(), "s2-interop-"));
  cpSync(join(fixtures, kind), dir, { recursive: true });
  return dir;
}
function check(kind, mutate, match, diagnosticLine) {
  const dir = copy(kind);
  try {
    if (mutate) mutate(dir);
    const result = typecheckPlugin(dir, { packagesDir: packages });
    if (match) {
      assert.equal(result.ok, false);
      assert.ok(
        result.diagnostics.some(
          (d) =>
            d.file === join(dir, "src/plugin.ts") &&
            (diagnosticLine ? d.line === diagnosticLine : d.line > 0) &&
            match.test(d.message)
        ),
        JSON.stringify(result.diagnostics)
      );
    } else assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
function source(dir, text) {
  writeFileSync(join(dir, "src/plugin.ts"), text);
}
test("protocol 2 infers verified producer and consumer contracts", () => {
  check("producer");
  check("consumer");
});
test("named bindings retain provider identity for same-name forwards", () =>
  check("named-bindings"));
test("named bindings reject swapped same-name provider handlers", () =>
  check("named-bindings", (d) => {
    source(d, `import {bindForwards} from "@s2script/sdk/plugin";
const racing=(event:{elapsedMs:number})=>console.log(event.elapsedMs);
const parkour=(event:{checkpoints:number})=>console.log(event.checkpoints);
bindForwards("@demo/racing",{OnRunFinished:parkour});
bindForwards("@demo/parkour",{OnRunFinished:racing});`);
  }, /elapsedMs|checkpoints/));
test("named bindings infer each provider's exact callback payload", () =>
  check("named-bindings", (d) => {
    source(d, `import {bindForwards} from "@s2script/sdk/plugin";
bindForwards("@demo/racing",{OnRunFinished:event=>{const wrong:string=event.elapsedMs;console.log(wrong)}});`);
  }, /number.*string/));
test("named bindings reject unknown forward keys", () =>
  check("named-bindings", (d) => {
    source(d, `import {bindForwards} from "@s2script/sdk/plugin";
bindForwards("@demo/racing",{OnRunFinished:event=>console.log(event.elapsedMs),OnRunFinishedd:()=>{}});`);
  }, /never/));
for (const [label, body] of [
  ["direct call", `import {bindForwards} from "@s2script/sdk/plugin";bindForwards("@demo/racing",{});`],
  ["aliased call", `import * as sdk from "@s2script/sdk/plugin";const {bindForwards:bind}=sdk;bind("@demo/racing",{});`],
]) test(`named bindings reject optional dependency ${label}`, () =>
  check("named-bindings", (d) => {
    optionalDependency(d);
    source(d, body);
  }, /pluginDependencies/));
test("named bindings reject async decision handlers", () =>
  check("consumer", (d) => {
    decisions(d, "consumer");
    source(d, `import {bindForwards} from "@s2script/sdk/plugin";
import {HookResult} from "@s2script/sdk/events";
bindForwards("@demo/counter",{OnRequest:async event=>event.identity?HookResult.Handled:HookResult.Continue});`);
  }, /Promise|HookResult/));
test("named bindings retain exact transform patch keys across unions", () =>
  check("consumer", (d) => {
    decisions(d, "consumer");
    source(d, `import {bindForwards} from "@s2script/sdk/plugin";
import {HookResult} from "@s2script/sdk/events";
declare const patch:{text:string}|{identity:string};
bindForwards("@demo/counter",{OnFormat:()=>({result:HookResult.Changed,patch})});`);
  }, /never|identity/));
test("protocol 2 rejects misspelled notification at its call site", () =>
  check(
    "consumer",
    (d) =>
      source(
        d,
        'import { use } from "@s2script/sdk/plugin"; use("@demo/counter").on("OnCountChangd", () => {});'
      ),
    /OnCountChangd/
  ));
test("protocol 2 checks producer methods without an annotation", () =>
  check(
    "producer",
    (d) =>
      source(
        d,
        'import { publish } from "@s2script/sdk/plugin"; publish("@demo/counter", { getCount: () => "bad" });'
      ),
    /number|setCount/
  ));
test("protocol 2 emits canonical metadata and exact declaration hashes", async () => {
  const dir = copy("producer");
  try {
    const archive = unzipSync(readFileSync(await buildPlugin(dir, packages)));
    const manifest = JSON.parse(strFromU8(archive["manifest.json"]));
    assert.equal(manifest.interfaceProtocol, 2);
    assert.equal(
      manifest.publishes["@demo/counter"].contract.metadata.version,
      1
    );
    assert.equal(
      manifest.publishes["@demo/counter"].contract.metadata.forwards
        .OnCountChanged.kind,
      "notification"
    );
    assert.match(
      manifest.publishes["@demo/counter"].contract.sha256,
      /^[a-f0-9]{64}$/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
for (const [name, statement, pattern] of [
  [
    "missing notification payload field",
    'publish("@demo/counter", impl).emit("OnCountChanged", {});',
    /count/,
  ],
  [
    "wrong notification payload type",
    'publish("@demo/counter", impl).emit("OnCountChanged", {count:"1"});',
    /number/,
  ],
  [
    "wrong provider name",
    'publish("@demo/wrong", impl);',
    /verified|authorized/,
  ],
  [
    "caller selected generic",
    'publish<{getCount():number}>("@demo/counter", impl);',
    /generic/,
  ],
])
  test(`protocol 2 rejects ${name}`, () =>
    check(
      "producer",
      (d) =>
        source(
          d,
          'import { publish } from "@s2script/sdk/plugin"; const impl={getCount:()=>1,setCount:(n:number)=>{console.log(n);}}; ' +
            statement
        ),
      pattern,
      1
    ));
test("protocol 2 missing verified copy never falls back to any", () =>
  check(
    "consumer",
    (d) => rmSync(join(d, ".s2script"), { recursive: true }),
    /verified contract/
  ));
test("protocol 2 forbids unhashed imported domain helpers", () =>
  check(
    "producer",
    (d) => {
      writeFileSync(
        join(d, "domain.d.ts"),
        "export interface Payload { count: number }"
      );
      writeFileSync(
        join(d, "api.d.ts"),
        'import type { Notification } from "@s2script/sdk/interfaces"; import type { Payload } from "./domain"; export interface Contract {methods:{getCount():number;setCount(n:number):void};forwards:{OnCountChanged:Notification<Payload>}}'
      );
    },
    /self-contained/
  ));
for (const type of [
  "any",
  "unknown",
  "bigint",
  "Promise<number>",
  "Record<string,number>",
  "{next: Payload}",
  "Date",
  "() => number",
])
  test(`protocol 2 rejects wire type ${type}`, () =>
    check(
      "producer",
      (d) => {
        writeFileSync(
          join(d, "api.d.ts"),
          `import type { Notification } from "@s2script/sdk/interfaces"; type Payload=${type}; export interface Contract {methods:{getCount():number;setCount(n:number):void};forwards:{OnCountChanged:Notification<Payload>}}`
        );
      },
      /unsupported|recursive/
    ));
test("protocol 2 rejects forged name associations", () =>
  check(
    "consumer",
    (d) => {
      writeFileSync(
        join(d, "src/forged.d.ts"),
        'import "@s2script/sdk/interfaces"; declare module "@s2script/sdk/interfaces" { interface InterfaceContracts { "@demo/forged": { methods: {}; forwards: {} } } }'
      );
      source(
        d,
        'import { use } from "@s2script/sdk/plugin"; use("@demo/forged");'
      );
    },
    /verified/
  ));
test("protocol 2 supports producer-as-import without implementation source", () =>
  check("consumer", (d) =>
    source(
      d,
      'import { getCount } from "@demo/counter"; const n:number=getCount(); console.log(n);'
    )
  ));
test("protocol 2 rejects arbitrary contract through an assigned use alias", () =>
  check(
    "consumer",
    (d) =>
      source(
        d,
        'import {use} from "@s2script/sdk/plugin"; const acquire=use; acquire<{wrong():string}>("@demo/counter");'
      ),
    /generic|constraint|never/
  ));
test("protocol 2 exported method declarations cannot disagree with Contract", () =>
  check(
    "producer",
    (d) =>
      writeFileSync(
        join(d, "api.d.ts"),
        readFileSync(join(d, "api.d.ts"), "utf8") +
          "\nexport declare function getCount(): string;"
      ),
    /export.*getCount|agree/
  ));
import { assembleDeployArchive } from "../src/registry/deploy.ts";
import { addPackage } from "../src/registry/add.ts";
test("protocol 2 publish/download roundtrip requests metadata and types only, then rejects stale bytes", async () => {
  const producer = copy("producer"),
    consumer = copy("consumer");
  try {
    const out = await buildPlugin(producer, packages),
      pkg = JSON.parse(readFileSync(join(producer, "package.json")));
    const packed = assembleDeployArchive(producer, pkg, out);
    rmSync(producer, { recursive: true, force: true });
    rmSync(join(consumer, ".s2script"), { recursive: true, force: true });
    const urls = [];
    await addPackage({
      pluginDir: consumer,
      spec: "@demo/counter",
      registryUrl: "https://example.invalid",
      fetch: async (url) => {
        urls.push(String(url));
        if (String(url).includes("/resolve"))
          return Response.json({
            name: "@demo/counter",
            version: "1.0.0",
            kind: "plugin",
            hasTypes: true,
            reviewState: "reviewed",
          });
        if (String(url).includes("/download/types"))
          return new Response(packed.types);
        throw Error("unexpected request " + url);
      },
    });
    assert.equal(urls.length, 2);
    assert.ok(
      urls.every((u) => u.includes("/resolve") || u.includes("/download/types"))
    );
    await buildPlugin(consumer, packages);
    const path = join(consumer, ".s2script/types/@demo/counter/index.d.ts");
    writeFileSync(
      path,
      readFileSync(path, "utf8") + "\n// stale byte change\n"
    );
    await assert.rejects(buildPlugin(consumer, packages), /hash|drift/);
  } finally {
    rmSync(producer, { recursive: true, force: true });
    rmSync(consumer, { recursive: true, force: true });
  }
});
for (const [file, kind, pattern] of [
  ["wrong-provider", "producer", /verified|never/],
  ["missing-method", "producer", /setCount/],
  ["wrong-result", "producer", /number/],
  ["undeclared-event", "consumer", /OnCountChangd/],
  ["missing-field", "producer", /count/],
  ["wrong-field", "producer", /number/],
])
  test(`separately compiled negative fixture: ${file}`, () =>
    check(
      kind,
      (d) =>
        source(
          d,
          readFileSync(join(fixtures, "invalid", file + ".ts"), "utf8")
        ),
      pattern,
      2
    ));
test("protocol 2 sibling contract wins over an incompatible copied contract", async () => {
  const root = mkdtempSync(join(tmpdir(), "s2-interop-workspace-"));
  try {
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        name: "interop-workspace",
        private: true,
        workspaces: ["producer", "consumer"],
        s2script: { workspace: { plugins: ["producer", "consumer"] } },
      })
    );
    cpSync(join(fixtures, "producer"), join(root, "producer"), {
      recursive: true,
    });
    cpSync(join(fixtures, "consumer"), join(root, "consumer"), {
      recursive: true,
    });
    const contract = join(root, "producer/api.d.ts");
    writeFileSync(
      contract,
      readFileSync(contract, "utf8").replaceAll(
        "count: number",
        "count: string"
      )
    );
    const result = typecheckPlugin(join(root, "consumer"), {
      packagesDir: packages,
    });
    assert.equal(result.ok, false);
    assert.ok(
      result.diagnostics.some(
        (d) =>
          d.file.endsWith("plugin.ts") &&
          d.line > 0 &&
          /string.*number/.test(d.message)
      ),
      JSON.stringify(result.diagnostics)
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("SDK canonical metadata matches the shared native acceptance fixture", async () => {
  const dir = copy("producer");
  try {
    const manifest = JSON.parse(
      strFromU8(
        unzipSync(readFileSync(await buildPlugin(dir, packages)))[
          "manifest.json"
        ]
      )
    );
    assert.deepEqual(
      manifest,
      JSON.parse(readFileSync(join(fixtures, "manifest.json")))
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
for (const member of [
  "methods: any; forwards: {}",
  "methods: {}; forwards: Record<string, Notification<number>>",
])
  test(`protocol 2 rejects unbounded contract member ${member}`, () =>
    check(
      "producer",
      (dir) =>
        writeFileSync(
          join(dir, "api.d.ts"),
          `import type {Notification} from "@s2script/sdk/interfaces";export interface Contract {${member}}`
        ),
      /finite|unsupported/
    ));
test("protocol 2 derives publications through namespace and assigned imported aliases", async () => {
  for (const text of [
    'import * as Plugin from "@s2script/sdk/plugin"; Plugin.publish("@demo/counter",{getCount:()=>1,setCount:(n:number)=>{console.log(n)}});',
    'import {publish as announce} from "@s2script/sdk/plugin"; const provide=announce; provide("@demo/counter",{getCount:()=>1,setCount:(n:number)=>{console.log(n)}});',
  ]) {
    const dir = copy("producer");
    try {
      source(dir, text);
      await buildPlugin(dir, packages);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
test("protocol 2 rejects undeclared methods supplied through an implementation variable", () =>
  check(
    "producer",
    (dir) =>
      source(
        dir,
        'import {publish} from "@s2script/sdk/plugin"; const impl={getCount:()=>1,setCount:(n:number)=>{console.log(n)},extra:()=>1};publish("@demo/counter",impl);'
      ),
    /undeclared method|agree/
  ));
test("protocol 2 rejects a forged association imported from outside the plugin directory", () => {
  const dir = copy("consumer"),
    outside = dir + "-forged.d.ts";
  try {
    writeFileSync(
      outside,
      'import type {Notification} from "@s2script/sdk/interfaces"; declare module "@s2script/sdk/interfaces" {interface InterfaceContracts {"@demo/counter": {methods:{getCount():string};forwards:{OnCountChanged:Notification<{count:string}>}}}}'
    );
    source(
      dir,
      `import ${JSON.stringify(
        outside
      )}; import {use} from "@s2script/sdk/plugin";use("@demo/counter").on("OnCountChanged",event=>{const s:string=event.count;console.log(s);});`
    );
    const result = typecheckPlugin(dir, { packagesDir: packages });
    assert.equal(result.ok, false);
    assert.ok(
      result.diagnostics.some((d) =>
        /associations are generated/.test(d.message)
      )
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { force: true });
  }
});

for (const expression of [
  'const { use: acquire } = Plugin; acquire<any>("@demo/counter");',
  'const acquire = Plugin["use"]; acquire<any>("@demo/counter");',
  'const { api: { use: acquire } } = { api: Plugin }; acquire<any>("@demo/counter");',
]) {
  test(`resolved SDK authority rejects indirect explicit generics: ${expression}`, async () => {
    const dir = copy("consumer");
    try {
      source(
        dir,
        `import * as Plugin from "@s2script/sdk/plugin"; ${expression}`
      );
      await assert.rejects(
        buildPlugin(dir, packages),
        /explicit generic arguments are forbidden/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}
test("destructured second publication cannot bypass producer agreement", async () => {
  const dir = copy("producer");
  try {
    source(
      dir,
      `import * as Plugin from "@s2script/sdk/plugin";
Plugin.publish("@demo/counter", {getCount: () => 1, setCount: (n: number) => { console.log(n); }});
const {publish: provide} = Plugin;
provide<any>("@demo/counter", {getCount: () => "bad", setCount: (n: number) => { console.log(n); }});`
    );
    await assert.rejects(
      buildPlugin(dir, packages),
      /explicit generic|producer implementation/
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
for (const implementation of [
  "async (n: number) => { console.log(n); }",
  "(n: number) => n",
  "(n: 1) => { console.log(n); }",
]) {
  test(`producer signature rejects ${implementation}`, () =>
    check(
      "producer",
      (d) =>
        source(
          d,
          `import {publish} from "@s2script/sdk/plugin"; publish("@demo/counter", {getCount: () => 1, setCount: ${implementation}});`
        ),
      /producer.*signature|producer.*result|producer.*input/
    ));
}
test("authored prototype names survive metadata for fields, methods and forwards", async () => {
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    const path = join(dir, "contract.d.ts");
    writeFileSync(
      path,
      `import type {Notification} from "@s2script/sdk/interfaces";
export interface Contract { methods: { __proto__(): number }; forwards: { __proto__: Notification<{__proto__: number}> } }`
    );
    const result = extractContract(path, packages);
    const m = result.metadata;
    assert.equal(Object.getPrototypeOf(m.methods), null);
    assert.equal(Object.getPrototypeOf(m.forwards), null);
    assert.equal(
      Object.getPrototypeOf(m.forwards.__proto__.payload.fields),
      null
    );
    assert.equal(Object.hasOwn(m.methods, "__proto__"), true);
    assert.equal(Object.hasOwn(m.forwards, "__proto__"), true);
    assert.equal(
      Object.hasOwn(m.forwards.__proto__.payload.fields, "__proto__"),
      true
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("union members keep their source order, so contract hashes survive the compiler", async () => {
  // The order of a union's variants is part of the contract hash. TypeScript 7 returns union
  // members sorted; this hash and these orders are what TypeScript 5.9 produced for the same file.
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    const path = join(dir, "contract.d.ts");
    writeFileSync(
      path,
      `import type { Notification } from "@s2script/sdk/interfaces";
export type Phase = "warmup" | "knife" | "live";
export interface Status { phase: "idle" | "loading" | Phase | "finished"; score?: 3 | 1 | 2; owner: { slot: number } | null }
export interface Contract {
  methods: { status(mode: "zeta" | "alpha"): Status | null };
  forwards: { OnPhase: Notification<{ from: Phase; to: "live" | "idle" | "knife" }> };
}
`
    );
    const { metadata, sha256 } = extractContract(path, packages);
    const values = (schema) => schema.variants.map((v) => v.value ?? v.kind);
    const status = metadata.methods.status;
    const fields = status.result.variants.find((v) => v.kind === "object").fields;
    assert.deepEqual(values(status.args[0].schema), ["zeta", "alpha"]);
    assert.deepEqual(values(status.result), ["null", "object"]);
    // "warmup" | "knife" | "live" were declared first, so they lead even inside a later union.
    assert.deepEqual(values(fields.phase.schema), ["warmup", "knife", "live", "idle", "loading", "finished"]);
    assert.deepEqual(values(fields.score.schema), [3, 1, 2]);
    assert.deepEqual(values(metadata.forwards.OnPhase.payload.fields.to.schema), ["knife", "live", "idle"]);
    assert.equal(sha256, "d19bfb27f760d617a1278fc1a23dbdbb6d7fd401a02868724c32416fed72287f");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("a literal alias declared above a union does not reorder it", async () => {
  // TypeScript 5.9 did not create the type of a bare literal alias body until something referred
  // to the alias, so `type Mode = "fast"` above `"slow" | "fast"` leaves "slow" first. Both
  // hashes are what TypeScript 5.9 produced for these files.
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    const path = join(dir, "contract.d.ts");
    const contract = (union) => `export type Mode = "fast";
export interface Contract {
  methods: { run(mode: ${union}): Mode | null };
  forwards: {};
}
`;
    const values = (schema) => schema.variants.map((v) => v.value ?? v.kind);
    writeFileSync(path, contract(`"slow" | "fast"`));
    const slowFirst = extractContract(path, packages);
    assert.deepEqual(values(slowFirst.metadata.methods.run.args[0].schema), ["slow", "fast"]);
    assert.equal(slowFirst.sha256, "02619d19c6ed01ad2ebb2a6c2d3f26e027e94279b10ad10e3cd086ba92469d2f");
    writeFileSync(path, contract(`"fast" | "slow"`));
    const fastFirst = extractContract(path, packages);
    assert.deepEqual(values(fastFirst.metadata.methods.run.args[0].schema), ["fast", "slow"]);
    assert.equal(fastFirst.sha256, "ceef18719d145bf40577f8457e0f96364b60564bf39424eacdb760c780649144");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("a generic's default and constraint take their place in the union order", async () => {
  // TypeScript 5.9 resolved a type parameter's constraint and default while checking the
  // declaration, so a literal there precedes one in a later union. Both hashes are what
  // TypeScript 5.9 produced for these files.
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    const path = join(dir, "contract.d.ts");
    const values = (schema) => schema.variants.map((v) => v.value ?? v.kind);
    writeFileSync(
      path,
      `export type Box<T = "fast"> = { v: T };
export interface Contract {
  methods: { run(mode: "slow" | "fast"): Box<"slow"> | null };
  forwards: {};
}
`
    );
    const byDefault = extractContract(path, packages);
    assert.deepEqual(values(byDefault.metadata.methods.run.args[0].schema), ["fast", "slow"]);
    assert.equal(byDefault.sha256, "502fad54d0e870c38bd02f37b16160d1138e6eba2416073ccbf9c4ce9d21658d");
    writeFileSync(
      path,
      `export type Wrap<T extends "fast"> = T[];
export interface Contract {
  methods: { run(mode: "slow" | "fast"): Wrap<"fast"> };
  forwards: {};
}
`
    );
    const byConstraint = extractContract(path, packages);
    assert.deepEqual(values(byConstraint.metadata.methods.run.args[0].schema), ["fast", "slow"]);
    assert.equal(byConstraint.sha256, "51a9295204c93ada12f813eeebd97d3658409791dd66824987b3216d73cc50e6");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("indexed access and a keyof constraint take their place in the union order", async () => {
  // TypeScript 5.9 resolved `Round["mode"]` where the alias stands, and comparing Transform's
  // writable keys with `keyof P` created the literal types of the payload's property names.
  // Both hashes are what TypeScript 5.9 produced for these files.
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    const path = join(dir, "contract.d.ts");
    const values = (schema) => schema.variants.map((v) => v.value ?? v.kind);
    writeFileSync(
      path,
      `export type RoundMode = Round["mode"];
export interface Contract {
  methods: { setMode(mode: "slow" | "fast"): void };
  forwards: {};
}
export interface Round { mode: "fast" | "slow" }
`
    );
    const indexed = extractContract(path, packages);
    assert.deepEqual(values(indexed.metadata.methods.setMode.args[0].schema), ["fast", "slow"]);
    assert.equal(indexed.sha256, "0c99a9cc3e665c1f67a5c506330380c0699e03a74fe0e75f10a59cce12f33007");
    writeFileSync(
      path,
      `import type { Transform } from "@s2script/sdk/interfaces";
export interface Contract {
  forwards: { OnPick: Transform<{ fast: number; b: string }, "b"> };
  methods: { pick(side: "hook" | "fast" | "b"): void };
}
`
    );
    const keyed = extractContract(path, packages);
    assert.deepEqual(values(keyed.metadata.methods.pick.args[0].schema), ["b", "fast", "hook"]);
    assert.equal(keyed.sha256, "a797a935ca2b44d88b0fe0d52f75084f0bf20288031d7fb521cc82c338532958");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("RFC 8785 canonical vectors agree with the shared host fixture", async () => {
  const { extractContract, canonical } = await import("../src/interop.ts");
  const fixture = JSON.parse(
    readFileSync(join(fixtures, "canonical.json"), "utf8")
  );
  const contract = extractContract(join(fixtures, "canonical.d.ts"), packages);
  assert.deepEqual(JSON.parse(JSON.stringify(contract)), fixture.contract);
  assert.equal(canonical(contract.metadata), fixture.canonical);
  assert.ok(
    fixture.canonical.indexOf("😀") < fixture.canonical.indexOf("\uE000")
  );
});
test("canonical metadata rejects non-finite numbers and lone surrogates", async () => {
  const { canonical } = await import("../src/interop.ts");
  for (const value of [
    Infinity,
    -Infinity,
    NaN,
    "\uD800",
    "\uDFFF",
    { "\uD800": 1 },
  ])
    assert.throws(() => canonical(value), /canonical metadata requires/);
  assert.equal(canonical({ pair: "😀", zero: -0 }), '{"pair":"😀","zero":0}');
});
test("a void annotation cannot hide an async producer implementation", () =>
  check(
    "producer",
    (d) =>
      source(
        d,
        `import {publish} from "@s2script/sdk/plugin";
import type {Contract} from "../api";
const methods: Contract["methods"] = { getCount: () => 1, setCount: async (n: number) => { console.log(n); } };
publish("@demo/counter", methods);`
      ),
    /producer.*result/
  ));
test("producer signature accepts a default for an optional contract input", () =>
  check("producer", (d) => {
    const path = join(d, "api.d.ts");
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        "setCount(count: number)",
        "setCount(count?: number)"
      )
    );
    source(
      d,
      `import {publish} from "@s2script/sdk/plugin";
publish("@demo/counter", {getCount: () => 1, setCount: (count: number = 0) => { console.log(count); }});`
    );
  }));
for (const alias of [
  "const {setCount} = methods;",
  "const {setCount: alias} = methods; const setCount = alias;",
  "const setCount = methods.setCount;",
  "const {api: {setCount}} = {api: methods};",
]) {
  test(`annotated async producer cannot hide through ${alias}`, () =>
    check(
      "producer",
      (d) =>
        source(
          d,
          `import {publish} from "@s2script/sdk/plugin";
import type {Contract} from "../api";
const methods: Contract["methods"] = {getCount: () => 1, setCount: async (n: number) => { console.log(n); }};
${alias}
publish("@demo/counter", {getCount: () => 1, setCount});`
        ),
      /producer.*result/
    ));
}
test("destructured annotated synchronous producer remains accepted", () =>
  check("producer", (d) =>
    source(
      d,
      `import {publish} from "@s2script/sdk/plugin";
import type {Contract} from "../api";
const methods: Contract["methods"] = {getCount: () => 1, setCount: (n: number) => { console.log(n); }};
const {setCount} = methods;
publish("@demo/counter", {getCount: () => 1, setCount});`
    )
  ));

const decisionContract = readFileSync(join(fixtures, "decisions.d.ts"), "utf8");
function decisions(dir, kind) {
  writeFileSync(
    join(
      dir,
      kind === "producer"
        ? "api.d.ts"
        : ".s2script/types/@demo/counter/index.d.ts"
    ),
    decisionContract
  );
}
test("decision forwards infer synchronous handlers and mode-specific producer results", () => {
  check("producer", (d) => {
    decisions(d, "producer");
    source(
      d,
      `import {publish} from "@s2script/sdk/plugin";
import {HookResult, type HookResultValue} from "@s2script/sdk/events";
const service=publish("@demo/counter",{getCount:()=>1,setCount:(n:number)=>{console.log(n)}});
const decision:HookResultValue=service.dispatch("OnRequest",{identity:"a"});
const formatted:{result:HookResultValue;payload:{identity:string;text:string}}=service.dispatch("OnFormat",{identity:"a",text:"before"});
console.log(decision,formatted,HookResult.Continue);`
    );
  });
  check("consumer", (d) => {
    decisions(d, "consumer");
    source(
      d,
      `import {use} from "@s2script/sdk/plugin";
import {HookResult} from "@s2script/sdk/events";
const service=use("@demo/counter");
service.on("OnRequest",p=>{console.log(p.identity);return HookResult.Handled;});
service.on("OnFormat",p=>({result:HookResult.Changed,patch:{text:p.text+"!"}}));`
    );
  });
});
for (const [name, kind, statement, pattern] of [
  [
    "async transform",
    "consumer",
    'service.on("OnFormat",async()=>({result:HookResult.Changed,patch:{text:"x"}}));',
    /Promise/,
  ],
  [
    "async hook",
    "consumer",
    'service.on("OnRequest",async()=>HookResult.Stop);',
    /Promise/,
  ],
  [
    "invalid hook result",
    "consumer",
    'service.on("OnRequest",()=>4);',
    /4|HookResult/,
  ],
  [
    "readonly patch",
    "consumer",
    'service.on("OnFormat",()=>({result:HookResult.Changed,patch:{identity:"b"}}));',
    /identity|patch/,
  ],
  [
    "extra patch key",
    "consumer",
    'service.on("OnFormat",()=>({result:HookResult.Changed,patch:{text:"b",identity:"b"}}));',
    /never|identity|patch/,
  ],
  [
    "extra result key",
    "consumer",
    'service.on("OnFormat",()=>({result:HookResult.Changed,extra:1}));',
    /never|extra|assignable/,
  ],
  [
    "wrong patch value",
    "consumer",
    'service.on("OnFormat",()=>({result:HookResult.Changed,patch:{text:1}}));',
    /string/,
  ],
  [
    "patch without Changed",
    "consumer",
    'service.on("OnFormat",()=>({result:HookResult.Handled,patch:{text:"b"}}));',
    /patch|result|assignable/,
  ],
  [
    "emit hook",
    "producer",
    'service.emit("OnRequest",{identity:"a"});',
    /OnRequest/,
  ],
  [
    "union dispatch assumed transform",
    "producer",
    'const event:"OnRequest"|"OnFormat"=Math.random()>0.5?"OnRequest":"OnFormat";console.log(service.dispatch(event,{identity:"a",text:"b"}).payload);',
    /payload/,
  ],
  [
    "dispatch notification",
    "producer",
    'service.dispatch("OnCountChanged",{count:1});',
    /OnCountChanged/,
  ],
])
  test(`decision forwards reject ${name}`, () =>
    check(
      kind,
      (d) => {
        decisions(d, kind);
        source(
          d,
          `import {publish,use} from "@s2script/sdk/plugin";import {HookResult} from "@s2script/sdk/events";
const service=${
            kind === "producer"
              ? 'publish("@demo/counter",{getCount:()=>1,setCount:(n:number)=>{console.log(n)}})'
              : 'use("@demo/counter")'
          };${statement}`
        );
      },
      pattern
    ));
test("decision metadata includes kind and sorted writable keys in its digest", async () => {
  const { extractContract } = await import("../src/interop.ts");
  const dir = copy("producer");
  try {
    decisions(dir, "producer");
    const path = join(dir, "api.d.ts");
    const first = extractContract(path, packages);
    assert.deepEqual(
      JSON.parse(JSON.stringify(first)),
      JSON.parse(readFileSync(join(fixtures, "decisions.json"), "utf8"))
    );
    assert.equal(first.metadata.forwards.OnRequest.kind, "hook");
    assert.deepEqual(first.metadata.forwards.OnFormat.writable, ["text"]);
    writeFileSync(
      path,
      decisionContract.replace(/OnRequest:\s*Hook</, "OnRequest:Notification<")
    );
    const changed = extractContract(path, packages);
    assert.deepEqual(
      first.metadata.forwards.OnRequest.payload,
      changed.metadata.forwards.OnRequest.payload
    );
    assert.notEqual(first.sha256, changed.sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

for (const [name, pattern] of [
  ["async-hook", /Promise/],
  ["illegal-hook-result", /4|HookResult/],
  ["illegal-patch-key", /never|patch/],
  ["illegal-response-key", /never|extra/],
]) {
  test(`separately compiled decision fixture: ${name}`, () =>
    check(
      "consumer",
      (d) => {
        decisions(d, "consumer");
        source(
          d,
          readFileSync(join(fixtures, "invalid", name + ".ts"), "utf8")
        );
      },
      pattern,
      4
    ));
}
for (const descriptor of [
  'Transform<{text:string},"missing">',
  "Transform<string,never>",
  "Transform<string[],never>",
  "Hook<any>",
  "{readonly __hookPayload: string}",
]) {
  test(`decision metadata rejects unsupported descriptor ${descriptor}`, async () => {
    const { extractContract } = await import("../src/interop.ts");
    const dir = copy("producer");
    try {
      const path = join(dir, "api.d.ts");
      writeFileSync(
        path,
        `import type {Hook,Transform} from "@s2script/sdk/interfaces"; export interface Contract {methods:{};forwards:{OnRequest:${descriptor}}}`
      );
      assert.throws(
        () => extractContract(path, packages),
        /constraint|finite object|unsupported|SDK/
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("decision patch union rejects an illegal key present in only one member", () =>
  check(
    "consumer",
    (d) => {
      decisions(d, "consumer");
      source(
        d,
        readFileSync(
          join(fixtures, "invalid", "illegal-patch-union-key.ts"),
          "utf8"
        )
      );
    },
    /never/,
    5
  ));
test("decision patch union accepts distinct writable fields in every member", () =>
  check("consumer", (d) => {
    writeFileSync(
      join(d, ".s2script/types/@demo/counter/index.d.ts"),
      `import type {Transform} from "@s2script/sdk/interfaces";
export interface Contract {methods:{};forwards:{OnFormat:Transform<{identity:string;text:string;suffix?:string},"text"|"suffix">}}`
    );
    source(
      d,
      `import {use} from "@s2script/sdk/plugin";
import {HookResult} from "@s2script/sdk/events";
const service=use("@demo/counter");
declare const patch: {text:string} | {suffix:string};
service.on("OnFormat",()=>({result:HookResult.Changed,patch}));`
    );
  }));

function optionalDependency(dir) {
  const path=join(dir,"package.json");
  const pkg=JSON.parse(readFileSync(path,"utf8"));
  pkg.s2script.optionalPluginDependencies=pkg.s2script.pluginDependencies;
  delete pkg.s2script.pluginDependencies;
  writeFileSync(path,JSON.stringify(pkg));
}
test("owned subscriptions and optional attachments infer contract and resource ownership",()=>{
  check("consumer",d=>{
    optionalDependency(d);
    source(d,`import {watchOptional,tryUse} from "@s2script/sdk/plugin";
import type {Subscription} from "@s2script/sdk/interfaces";
const watch:Subscription=watchOptional("@demo/counter",(service,scope)=>{
  const resource=scope.own({dispose(){},label:"owned"});console.log(resource.label);
  scope.own(service.on("OnCountChanged",event=>console.log(event.count)));
});
tryUse("@demo/counter")?.on("OnCountChanged",()=>{}).dispose();
watch.dispose();`);
  });
});

for(const [label,body] of [
  ["hard dependency",`import {watchOptional} from "@s2script/sdk/plugin";watchOptional("@demo/counter",()=>{});`],
  ["hard dependency alias",`import * as sdk from "@s2script/sdk/plugin";const {watchOptional:watch}=sdk;watch("@demo/counter",()=>{});`],
]) test(`optional attachment rejects ${label}`,()=>check("consumer",d=>source(d,body),/optionalPluginDependencies/));
for (const callback of [
  'async () => {}',
  '() => ({ then(resolve: () => void) { resolve(); } })',
  '() => Math.random() ? Promise.resolve() : undefined',
]) test(`optional attachment rejects thenable callback ${callback}`, () =>
  check("consumer", d => {
    optionalDependency(d);
    source(d,`import {watchOptional} from "@s2script/sdk/plugin";watchOptional("@demo/counter",${callback});`);
  }, /synchronous attachment/));
test("optional attachment rejects annotated async callback aliases", () =>
  check("consumer", d => {
    optionalDependency(d);
    source(d,`import {watchOptional} from "@s2script/sdk/plugin";
const attach: () => void = async () => {}; const alias = attach;
watchOptional("@demo/counter",alias);`);
  }, /synchronous attachment/));

for (const [label, extra] of [
  ['function', 'export declare function ghost(): string;'],
  ['constant', 'export declare const MAGIC: number;'],
  ['enum', 'export declare enum Magic { One = 1 }'],
  ['aliased function', 'declare function hidden(): string; export { hidden as ghost };'],
  ['aliased constant', 'declare const hidden: number; export { hidden as MAGIC };'],
  ['aliased enum', 'declare enum Hidden { One = 1 } export { Hidden as Magic };'],
]) test(`protocol 2 rejects unsupported ${label} in producer and copied consumer contracts`, async () => {
  for (const kind of ['producer', 'consumer']) {
    const dir = copy(kind);
    try {
      const path = join(dir, kind === 'producer' ? 'api.d.ts' : '.s2script/types/@demo/counter/index.d.ts');
      writeFileSync(path, readFileSync(path, 'utf8') + '\n' + extra);
      const result = typecheckPlugin(dir, {packagesDir: packages});
      assert.equal(result.ok, false);
      assert.match(JSON.stringify(result.diagnostics), /unsupported value export/);
      await assert.rejects(buildPlugin(dir, packages), /unsupported value export/);
    } finally { rmSync(dir, {recursive: true, force: true}); }
  }
});
test('protocol 2 retains type-only exports and agreeing direct method declarations', async () => {
  for (const kind of ['producer', 'consumer']) {
    const dir = copy(kind);
    try {
      const path = join(dir, kind === 'producer' ? 'api.d.ts' : '.s2script/types/@demo/counter/index.d.ts');
      writeFileSync(path, readFileSync(path, 'utf8') + `
export interface Count { count: number }
export type CountAlias = Count;
type LocalCount = Count; export type {LocalCount};
declare function count(): number; export {count as getCount};
export declare function setCount(n: number): void;
declare const hidden: number; export type {hidden};
`);
      if (kind === 'consumer') source(dir, `import {getCount, setCount, on} from '@demo/counter';
import type {Count, CountAlias, LocalCount, hidden} from '@demo/counter';
export function OnPluginStart(): void {
 const a: Count = {count: getCount()}; const b: CountAlias = a; const c: LocalCount = b;
 const n: typeof hidden = c.count; setCount(n);
 const sub = on('OnCountChanged', e => console.log(e.count)); sub.dispose();
}`);
      assert.equal(typecheckPlugin(dir, {packagesDir: packages}).ok, true);
      await buildPlugin(dir, packages);
    } finally { rmSync(dir, {recursive: true, force: true}); }
  }
});
