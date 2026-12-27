import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { cs2AddonBundle } from "./cs2-addon.mjs";

// A fake world: point_script entities with a JSON-only global store standing in for the game's VM.
function host() {
  const log = [];
  const entities = [];
  let nextId = 100;
  function makeRef(cls, index) {
    const ref = {
      index, id: nextId++, cls, live: true, name: null, globals: new Map(), spawned: null,
      isValid() { return this.live; },
      teleport(o, a) { log.push(["teleport", o, a]); return this.live; },
      spawn(kv) { this.spawned = kv; this.name = kv.targetname ?? null; return !kv.fail; },
      remove() { const was = this.live; this.live = false; return was; },
      acceptInput(input, value, activator) { log.push(["input", input, value, activator]); return this.live; },
    };
    entities.push(ref);
    return ref;
  }
  const byKey = (index, id) => entities.find(e => e.index === index && e.id === id && e.live);
  const ctx = vm.createContext({
    __s2pkg_cs2: {},
    __s2pkg_entity: {
      createEntity: cls => makeRef(cls, entities.length + 1),
      Entity: { findByClass: cls => entities.filter(e => e.live && e.cls === cls) },
    },
    __s2_ent_script_get(index, id, name) {
      const e = byKey(index, id);
      return e && e.cls === "point_script" && e.globals.has(name) ? e.globals.get(name) : null;
    },
    __s2_ent_script_set(index, id, name, json) {
      const e = byKey(index, id);
      if (!e || e.cls !== "point_script") return false;
      JSON.parse(json);
      e.globals.set(name, json);
      log.push(["set", name, json]);
      return true;
    },
  });
  vm.runInContext(readFileSync(new URL("../../../games/cs2/js/pointscript.js", import.meta.url), "utf8"), ctx);
  return { PointScript: ctx.__s2pkg_cs2.PointScript, entities, makeRef, log };
}

test("pointscript implementation is included in the shipped bundle", () => {
  assert.match(cs2AddonBundle, /cs2\.PointScript = PointScript/);
});

test("script paths normalise to the .vjs keyvalue form", () => {
  const { PointScript } = host();
  assert.equal(PointScript.path("scripts/a.vjs"), "scripts/a.vjs");
  assert.equal(PointScript.path("scripts/a.js"), "scripts/a.vjs");
  assert.equal(PointScript.path("scripts/a.vjs_c"), "scripts/a.vjs");
  assert.equal(PointScript.path("scripts\\sub\\a.vjs"), "scripts/sub/a.vjs");
  assert.throws(() => PointScript.path(""), { name: "TypeError" });
});

test("precache adds the normalised path to the manifest", () => {
  const { PointScript } = host();
  const added = [];
  assert.equal(PointScript.precache({ add: p => { added.push(p); return true; } }, "scripts/a.js"), true);
  assert.deepEqual(added, ["scripts/a.vjs"]);
  assert.throws(() => PointScript.precache(null, "scripts/a.vjs"), { name: "TypeError" });
});

test("spawn creates a point_script with cs_script, targetname and placement", () => {
  const { PointScript, log } = host();
  const s = PointScript.spawn("scripts/a.vjs", { targetname: "a", origin: [1, 2, 3], keyvalues: { foo: 1 } });
  assert.equal(s.ref.cls, "point_script");
  assert.deepEqual({ ...s.ref.spawned }, { cs_script: "scripts/a.vjs", targetname: "a", foo: 1 });
  assert.deepEqual([...log[0][1]], [1, 2, 3]);
  assert.equal(PointScript.find("a").length, 1);
  assert.equal(PointScript.all().length, 1);
});

test("a rejected spawn removes the entity and returns null", () => {
  const { PointScript, entities } = host();
  assert.equal(PointScript.spawn("scripts/a.vjs", { keyvalues: { fail: true } }), null);
  assert.equal(entities[0].live, false);
});

test("input fires RunScriptInput with the handler name", () => {
  const { PointScript, log } = host();
  const s = PointScript.spawn("scripts/a.vjs");
  assert.equal(s.input("ping"), true);
  assert.deepEqual(log.at(-1).slice(0, 3), ["input", "RunScriptInput", "ping"]);
  assert.equal(s.input(""), false);
});

test("set and get copy values as JSON", () => {
  const { PointScript, log } = host();
  const s = PointScript.spawn("scripts/a.vjs");
  const value = { n: 42, list: [1, "two", null], nested: { ok: true } };
  assert.equal(s.set("state", value), true);
  value.n = 0;
  assert.deepEqual(JSON.parse(JSON.stringify(s.get("state"))), { n: 42, list: [1, "two", null], nested: { ok: true } });
  assert.equal(s.get("missing"), undefined);
  assert.equal(s.set("x", undefined), false);
  assert.equal(s.set("x", () => 1), false);
  assert.equal(s.set("x", 10n), false);
  const cyclic = {}; cyclic.self = cyclic;
  assert.equal(s.set("x", cyclic), false);
  assert.equal(log.filter(l => l[0] === "set").length, 1);
  assert.throws(() => s.get(""), { name: "TypeError" });
});

test("a removed script reads undefined and refuses writes", () => {
  const { PointScript } = host();
  const s = PointScript.spawn("scripts/a.vjs");
  s.set("v", 1);
  assert.equal(s.remove(), true);
  assert.equal(s.isValid(), false);
  assert.equal(s.get("v"), undefined);
  assert.equal(s.set("v", 2), false);
  assert.equal(s.input("ping"), false);
  assert.equal(s.remove(), false);
});

test("from wraps only point_script entities", () => {
  const { PointScript, makeRef } = host();
  const other = makeRef("prop_dynamic", 9);
  assert.equal(PointScript.from(other), null);
  const mapScript = makeRef("point_script", 10);
  assert.equal(PointScript.from(mapScript).ref, mapScript);
  assert.equal(PointScript.from(null), null);
});
