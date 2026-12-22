/**
 * `ui` — offline tests over the real shipped CS2 addon bundle (see cs2-addon.mjs).
 */
import { test } from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript5";
import { cs2AddonBundle, cs2AdapterContracts } from "./cs2-addon.mjs";
import { sharedSwitchFixture } from "../../../games/cs2/js/shared-switch-fixture.js";
import { installClientHost } from "./client-host.mjs";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");

function compileUiContract(source) {
  const filename = join(repoRoot, "ui-result-contract.ts");
  const configFile = ts.readConfigFile(join(repoRoot, "tsconfig.base.json"), ts.sys.readFile);
  const config = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot);
  const host = ts.createCompilerHost(config.options);
  const getSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, ...args) => name === filename
    ? ts.createSourceFile(name, source, languageVersion, true)
    : getSourceFile(name, languageVersion, ...args);
  const program = ts.createProgram(
    [filename, join(repoRoot, "packages/sdk/globals.d.ts")],
    config.options,
    host,
  );
  return ts.getPreEmitDiagnostics(program);
}

const HUD_CALLS = [
  "setHasClassForPlayer",
  "setDialogVariableStringForPlayer",
  "setInputCaptureEnabledForPlayer",
];

const BASE_CALLS = [
  "commitSuicide", "changeTeam", "switchTeam", "terminateRound",
  "respawn", "setPawn", "giveNamedItem", "removePlayerItem",
  ...HUD_CALLS,
];

function makeHost({ ready = BASE_CALLS, onInvoke, onHook, entities = [], signon = 6 } = {}) {
  const readySet = new Set(ready);
  const invokes = [];
  const hooks = [];
  const hookSubs = [];
  const logs = [];
  const created = [];
  let mapReady = false;
  let activeHandlers = [];
  let disconnectHandlers = [];
  let mapStartHandlers = [];

  function EntityRef(index, id) {
    this.index = index;
    this.id = id;
    this.live = true;
  }
  EntityRef.prototype.isValid = function () { return this.live !== false; };
  EntityRef.prototype.remove = function () { this.live = false; return true; };

  const entityList = entities.slice();

  const ctx = {
    __s2require: (n) => {
      if (n === "@s2script/sdk/entity") return { EntityRef };
      if (n === "@s2script/sdk/math") {
        return {
          Vector: function (x, y, z) { this.x = x; this.y = y; this.z = z; },
          QAngle: function (x, y, z) { this.x = x; this.y = y; this.z = z; },
        };
      }
      if (n === "@s2script/sdk/events") return {};
      return null;
    },
    __s2_game_call_ready: (name) => readySet.has(name),
    __s2_game_call_receiverless: () => false,
    __s2_game_call_status: (name) => readySet.has(name) ? "available" : "degraded: " + name,
    __s2_game_call_invoke: (name, index, id, args) => {
      invokes.push({ name, index, id, args });
      return onInvoke ? onInvoke(name, args, { index, id }) : undefined;
    },
    // The S2 adapter natives the package bootstrap captures (see games/cs2/js/adapters).
    __s2_adapter_contracts: cs2AdapterContracts,
    __s2_function_adapter_register: () => ({}),
    __s2_function_adapter_subscribe: (name, adapter, phase, handler) => {
      hooks.push({ name, adapter, phase, handler });
      hookSubs.push(handler);
      return { status: "active" };
    },
    __s2_schema_offset: () => -1,
    __s2_client_connected: () => true,
    __s2_client_signon: () => signon,
    __s2_cvar_get: (n) => (n === "mm_extra_addons" ? "3790153369" : ""),
    __s2_map_start_subscribe: (h) => { mapStartHandlers.push(h); return 1; },
    __s2_client_subscribe: (ev, h) => {
      if (ev === "active") activeHandlers.push(h);
      if (ev === "disconnect") disconnectHandlers.push(h);
      return 1;
    },
    __s2pkg_entity: {
      EntityRef,
      Entity: {
        findByClass: (cls) => (cls === "custom_hud_layout" ? entityList.filter((e) => e.isValid()) : []),
      },
      createEntity: (cls, kv) => {
        const ref = new EntityRef(500 + created.length, 9 + created.length);
        ref.name = kv.targetname || null;
        ref.kv = kv;
        created.push(ref);
        entityList.push(ref);
        return ref;
      },
    },
    __s2pkg_server: {
      Server: {
        getCvar: (n) => ctx.__s2_cvar_get(n),
        onMapStart: (h) => { mapStartHandlers.push(h); },
      },
    },
    __s2pkg_clients: {
      Clients: {
        all: () => [{ slot: 0, signonState: signon }],
        onActive: (h) => { activeHandlers.push(h); },
        onDisconnect: (h) => { disconnectHandlers.push(h); },
      },
    },
    console: { log: (m) => logs.push(String(m)) },
  };

  const switches = sharedSwitchFixture(
    (index, id) => entityList.find(e => e.index === index && e.id === id && e.isValid()),
    (name, entity, slot, on) => {
      if (!readySet.has(name)) return "unavailable: " + name;
      const result = ctx.__s2_game_call_invoke(name, entity.index, entity.id, [slot, on]);
      return result === null ? "unavailable: " + name + " invocation failed" : null;
    },
  );
  ctx.__s2_shared_entity_switch = switches.native("test-plugin");
  ctx.__s2pkg_cs2 = {
    Player: {
      all: () => [],
    },
  };
  ctx.globalThis = ctx;
  const clientHost = installClientHost(ctx, [0, 1]);
  const replaceClient = clientHost.replace;
  clientHost.replace = slot => { switches.clearSlot(slot); replaceClient(slot); };
  Object.assign(ctx.__s2pkg_clients.Clients, {
    onActive: h => activeHandlers.push(h), onDisconnect: h => disconnectHandlers.push(h),
  });
  Object.defineProperty(ctx.__s2pkg_clients.Client.prototype, 'signonState', { get: () => signon });
  vm.createContext(ctx);
  vm.runInContext(cs2AddonBundle, ctx);

  function armPlugin() {
    const pending = [];
    let armed = false;
    const reg = (fn) => { if (armed) fn(); else pending.push(fn); };
    const viaId = (call) => call;
    const ui = ctx.__s2pkg_game_ctx.ui(reg, viaId);
    ctx.__s2_ctx_arm = () => { armed = true; pending.forEach((f) => f()); };
    return ui;
  }

  function fireActive(slot) {
    activeHandlers.forEach((h) => h({ slot: slot }));
  }

  function fireMapStart() {
    mapStartHandlers.forEach((h) => h());
  }

  function fireClick(buttonId, playerRef) {
    for (const sub of hookSubs) sub({ player: playerRef, buttonId });
  }

  return {
    ctx, invokes, hooks, logs, created, armPlugin, fireActive, fireMapStart, fireClick, EntityRef, clientHost,
    fireDisconnect: client => disconnectHandlers.forEach(h => h(client)),
  };
}

test("bundle includes ui.js", () => {
  assert.match(cs2AddonBundle, /required workshop addons/);
  assert.match(cs2AddonBundle, /ctx\.ui/);
});

for (const observable of [undefined, false, true]) {
  test(`HUD observable=${observable} survives deferred spawn and map replacement`, () => {
    const h = makeHost({ signon: 0 });
    const ui = h.armPlugin();
    const hud = ui.create({ addons: ["3790153369"], resource: "panorama/layout/custom_game/observe.xml", observable });
    assert.equal(hud.spec.observable, observable === true);
    assert.equal(h.created.length, 0);
    h.ctx.__s2_ctx_arm();
    h.fireActive(0);
    assert.equal(h.created[0].kv.observable, observable === true ? "1" : "0");
    h.created[0].live = false;
    h.fireMapStart();
    h.fireActive(0);
    assert.equal(h.created[1].kv.observable, observable === true ? "1" : "0");
  });
}

test("HUD rejects non-boolean observation policy and conflicting reuse", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  const spec = { addons: ["3790153369"], resource: "panorama/layout/custom_game/observe.xml" };
  for (const observable of ["false", 0, 1, null]) {
    assert.throws(() => ui.create({ ...spec, observable }), /observable.*boolean/);
  }
  const hud = ui.create(spec);
  assert.equal(ui.create({ ...spec, observable: false }), hud);
  assert.throws(() => ui.create({ ...spec, observable: true }), /observable.*conflict/);
  assert.throws(() => ui.createLayout({ ...spec, observable: true }), /observable.*conflict/);
});

test("separate plugin contexts cannot adopt a layout with the opposite observation policy", () => {
  const h = makeHost();
  const spec = { addons: ["3790153369"], resource: "panorama/layout/custom_game/observe.xml" };
  const first = h.armPlugin();
  first.create(spec);
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  const second = h.armPlugin();
  second.create({ ...spec, observable: true });
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  assert.equal(h.created.length, 2);
  assert.notEqual(h.created[0].name, h.created[1].name);
  assert.equal(h.created[0].kv.observable, "0");
  assert.equal(h.created[1].kv.observable, "1");
});

test("hudkit does not silently discard a conflicting observation policy", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  const spec = ui.kit.descriptor;
  assert.equal(spec.observable, false);
  assert.throws(() => ui.components({ ...spec, observable: true }), /observable.*conflict/);
});

test("setHasClassForPlayer arg order and enum status int", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  const err = hud.show(0, "s2_dialog");
  assert.equal(err, null);
  assert.equal(h.invokes.length, 1);
  assert.equal(h.invokes[0].name, "setHasClassForPlayer");
  assert.deepEqual(h.invokes[0].args.slice(0, 4), [0, "s2_dialog", "s2-hidden", 0]);
});

test("setDialogVariableStringForPlayer arg order", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.setText(0, "s2_dialog_title", "hello");
  assert.equal(h.invokes[0].name, "setDialogVariableStringForPlayer");
  assert.deepEqual(h.invokes[0].args, [0, "s2_dialog_title", "title", "hello"]);
});

test("setInputCaptureEnabledForPlayer on show with cursor", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.show(0, "s2_dialog", { cursor: true });
  assert.deepEqual(h.invokes.map((i) => i.name), [
    "setHasClassForPlayer",
    "setInputCaptureEnabledForPlayer",
  ]);
  assert.deepEqual(h.invokes[1].args, [0, true]);
});

test("rejects .vxml resource extension", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  assert.throws(
    () => ui.hud({
      addons: ["3790153369"],
      resource: "panorama/layout/custom_game/x.vxml",
      hideClass: "h",
      text: {},
      buttons: [],
      meters: {},
    }),
    /\.xml source extension|must be under panorama/,
  );
});

test("create() throw prefix is CustomHudLayout.create", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  assert.throws(
    () => ui.hud({
      addons: [],
      resource: "panorama/layout/custom_game/x.xml",
      hideClass: "h",
      text: {},
      buttons: [],
      meters: {},
    }),
    /^Error: CustomHudLayout\.create: spec\.addons must be a non-empty string array$/,
  );
});

test("degraded setHasClassForPlayer returns named reason", () => {
  const h = makeHost({ ready: BASE_CALLS.filter((n) => n !== "setHasClassForPlayer") });
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  const err = hud.show(0, "s2_dialog");
  assert.match(err, /unavailable/);
  assert.equal(h.invokes.length, 0);
});

test("no entity spawn before active-client readiness", () => {
  const h = makeHost({ signon: 2 });
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  ui.createLayout();
  const hud = ui.hud();
  const err = hud.show(0, "s2_dialog");
  assert.match(err, /not ready/);
  assert.equal(h.created.length, 0);
});

test("createLayout is idempotent by targetname", () => {
  const existing = [];
  const h = makeHost({ entities: existing });
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.show(0, "s2_dialog");
  assert.equal(h.created.length, 1);
  const first = h.created[0];
  existing.push(first);
  h.invokes.length = 0;
  ui.createLayout();
  hud.forget(0);
  hud.show(0, "s2_dialog");
  assert.equal(h.created.length, 1, "a second createLayout must find the existing entity");
  assert.equal(h.invokes[0].index, first.index);
});

test("hud() after an active client spawns the layout", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  const hud = ui.hud();
  const err = hud.show(0, "s2_dialog");
  assert.equal(err, null);
  assert.equal(h.created.length, 1, "hud() must spawn once a client is active");
  assert.equal(h.invokes.length, 1);
});

test("hud() before join, then onActive, spawns without createLayout", () => {
  const h = makeHost({ signon: 2 });
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  const hud = ui.hud();
  assert.equal(h.created.length, 0, "no spawn before an active client");
  h.fireActive(0);
  const err = hud.show(0, "s2_dialog");
  assert.equal(err, null);
  assert.equal(h.created.length, 1, "player-join must spawn layouts registered at load");
});

test("createLayout from onActive spawns", () => {
  const h = makeHost({ signon: 2 });
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.ctx.__s2pkg_clients.Clients.onActive(() => {
    const err = ui.createLayout();
    assert.equal(err, null);
  });
  assert.equal(h.created.length, 0);
  h.fireActive(0);
  assert.equal(h.created.length, 1);
});


test("setPool overflow refuses without invoke", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  const err = hud.setPool(0, "rows", new Array(9).fill(["x"]));
  assert.match(err, /paginate/);
  assert.equal(h.invokes.length, 0);
});

test("setPool uses per-slot vars", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.setPool(0, "rows", [["a"], ["b"]]);
  const varCalls = h.invokes.filter((i) => i.name === "setDialogVariableStringForPlayer");
  assert.deepEqual(varCalls[0].args, [0, "s2_row_0", "row0", "a"]);
  assert.deepEqual(varCalls[1].args, [0, "s2_row_1", "row1", "b"]);
});

test("setMeter(50) applies s2-w5 and clears previous step", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.setMeter(0, "meter", 20);
  hud.setMeter(0, "meter", 50);
  const classCalls = h.invokes.filter((i) => i.name === "setHasClassForPlayer");
  const applied = classCalls.map((c) => c.args[2]);
  assert.ok(applied.includes("s2-w2"));
  assert.ok(applied.includes("s2-w5"));
  assert.ok(applied.some((c) => c === "s2-w2" && classCalls.find((x) => x.args[2] === "s2-w2").args[3] === 1));
  assert.ok(applied.some((c) => c === "s2-w2" && classCalls.some((x) => x.args[2] === "s2-w2" && x.args[3] === 0)));
});

test("cursor lease released across two panels on same layout", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.show(0, "s2_dialog", { cursor: true });
  hud.show(0, "s2_banner", { cursor: true });
  hud.hide(0, "s2_dialog");
  assert.equal(h.invokes.filter((i) => i.name === "setInputCaptureEnabledForPlayer" && i.args[1] === false).length, 0);
  hud.hide(0, "s2_banner");
  assert.deepEqual(
    h.invokes.filter((i) => i.name === "setInputCaptureEnabledForPlayer" && i.args[1] === false).map((i) => i.args),
    [[0, false]],
  );
});

test("disabled button blocks dispatchClick", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  let fired = false;
  hud.onClick("s2_btn_0", () => { fired = true; });
  hud.setDisabled(0, "s2_btn_0", true);
  assert.equal(hud.dispatchClick(0, "s2_btn_0"), false);
  assert.equal(fired, false);
});

test("click handler receives a HudPlayer bound to the clicker slot", () => {
  const h = makeHost();
  h.clientHost.connect(2);
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.create({
    addons: ["3790153369"],
    resource: "panorama/layout/custom_game/s2script_hud.xml",
    hideClass: "s2-hidden",
    buttons: ["s2_btn_0"],
  });
  let seen = null;
  hud.onClick("s2_btn_0", (p) => { seen = p; });
  const controller = new h.EntityRef(3, 3); // controller index = slot + 1
  h.ctx.__s2pkg_cs2.Player = {
    fromSlot: (slot) => slot === 2 ? { slot, ref: controller } : null,
  };
  h.fireClick("s2_btn_0", new h.EntityRef(3, 3));
  assert.equal(seen.slot, 2);
  assert.equal(typeof seen.hide, "function");
  assert.equal(hud.forSlot(2), seen, "the click view is the cached forSlot object");
});

test("button id collision throws", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  ui.createLayout();
  const hud = ui.hud();
  hud.onClick("s2_btn_0", () => {});
  assert.throws(() => hud.onClick("s2_btn_0", () => {}), /conflicting handler/);
});

test("one click hook is installed in the plugin load window before routes are added", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  assert.equal(h.hooks.filter((x) => x.name === "customHudClicked").length, 1);
  ui.createLayout();
  const hud = ui.hud();
  hud.onClick("s2_btn_0", () => {});
  ui.onCustomHudClicked(() => {});
  assert.equal(h.hooks.filter((x) => x.name === "customHudClicked").length, 1);
});

test("MAM banner emitted once on first hud()", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  ui.hud();
  ui.hud();
  const banners = h.logs.filter((l) => l.includes("required workshop addons"));
  assert.equal(banners.length, 1);
});

test("map reset clears entity cache and readiness", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  ui.createLayout();
  const hud = ui.hud();
  hud.show(0, "s2_dialog");
  assert.equal(h.created.length, 1);
  for (const e of h.created) e.live = false;
  h.fireMapStart();
  const err = hud.show(0, "s2_dialog");
  assert.match(err, /not ready/);
  h.fireActive(0);
  assert.equal(hud.show(0, "s2_dialog"), null);
  assert.equal(h.created.length, 2, "the next player-join must respawn the layout");
});

test("onCustomHudClicked wrapper returns Continue", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  ui.onCustomHudClicked(() => {});
  assert.equal(h.hooks.length, 1);
  const ret = h.hooks[0].handler({ player: null, buttonId: "x" });
  assert.equal(ret, 0);
});

test("onClicked view includes slot, -1 when the clicker did not resolve", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  let seen = null;
  ui.onClicked((view) => { seen = view; });
  h.hooks[0].handler({ player: null, buttonId: "x" });
  assert.equal(seen.slot, -1);
  assert.equal(seen.buttonId, "x");
});

test("create() requires a spec; probe() is the workshop probe", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  assert.throws(() => ui.create(), /layout spec is required/);
  const probe = ui.probe();
  assert.equal(probe.spec.resource, "panorama/layout/custom_game/s2script_hud.xml");
  assert.equal(probe.spec.hideClass, "s2-hidden");
});

test("create() fills optional spec fields", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  const layout = ui.create({
    addons: ["3790153369"],
    resource: "panorama/layout/custom_game/minimal.xml",
  });
  assert.equal(layout.spec.hideClass, "s2-hide");
  assert.deepEqual(layout.spec.buttons, []);
  assert.deepEqual(layout.spec.meters, {});
});

test("forSlot binds drive calls to one player", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  const layout = ui.probe();
  const p = layout.forSlot(0);
  assert.equal(p, layout.forSlot(0));
  assert.notEqual(p, layout.forSlot(1));
  const err = p.show("s2_dialog");
  assert.equal(err, null);
  assert.equal(h.invokes[0].name, "setHasClassForPlayer");
  assert.deepEqual(h.invokes[0].args.slice(0, 4), [0, "s2_dialog", "s2-hidden", 0]);
});

test("set() accepts a field map", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  const layout = ui.probe();
  layout.forSlot(0).set({ foo: "a", bar: "b" });
  const vars = h.invokes.filter((i) => i.name === "setDialogVariableStringForPlayer");
  assert.deepEqual(vars[0].args, [0, "foo", "foo", "a"]);
  assert.deepEqual(vars[1].args, [0, "bar", "bar", "b"]);
});

test("unchanged dialog values and classes are not re-sent", () => {
  const h = makeHost();
  const ui = h.armPlugin();
  h.ctx.__s2_ctx_arm();
  h.fireActive(0);
  const layout = ui.probe();
  const p = layout.forSlot(0);
  p.setText("s2_dialog_title", "hello");
  const n = h.invokes.length;
  p.setText("s2_dialog_title", "hello");
  assert.equal(h.invokes.length, n, "identical setText must not invoke again");
  p.setText("s2_dialog_title", "world");
  assert.equal(h.invokes.length, n + 1);
  p.show("s2_dialog");
  const afterShow = h.invokes.length;
  p.show("s2_dialog");
  assert.equal(h.invokes.length, afterShow, "identical show must not invoke again");
  // `forget` is no longer pure bookkeeping: it forces input capture off and paints the departing
  // slot's panels back to their markup defaults, so that the slot's NEXT occupant does not inherit
  // a cursor grab or a half-drawn sheet. Those are real engine calls, so an ABSOLUTE count here
  // would be pinning the old silent-forget behaviour rather than the property under test.
  layout.forget(0);
  assert.ok(h.invokes.length > afterShow, "forget must reset the slot on the engine, not just in its books");
  const afterForget = h.invokes.length;
  p.setText("s2_dialog_title", "world");
  assert.equal(h.invokes.length, afterForget + 1, "forget clears the diff cache, so the same value is sent again");
});

test("HUD cache, cursor, disabled state and retained views belong to the connection", () => {
  const h = makeHost();
  const ui = h.armPlugin(); h.ctx.__s2_ctx_arm(); h.fireActive(0);
  const layout = ui.probe();
  const a = h.ctx.__s2pkg_clients.Clients.fromSlot(0);
  const old = layout.forSlot(0);
  assert.equal(old.isValid(), true);
  let clicks = 0;
  layout.onClick('s2_btn_0', () => clicks++);
  old.setText('s2_dialog_title', 'same');
  old.cursor(true);
  old.setDisabled('s2_btn_0', true);
  h.clientHost.replace(0);
  assert.equal(old.isValid(), false, "the retained HUD view exposes its stale client lifetime");
  const fresh = layout.forSlot(0);
  assert.equal(fresh.isValid(), true);
  h.invokes.length = 0;
  fresh.setText('s2_dialog_title', 'same');
  assert.equal(h.invokes.filter(i => i.name === 'setDialogVariableStringForPlayer').length, 1);
  fresh.cursor(true);
  assert.equal(h.invokes.filter(i => i.name === 'setInputCaptureEnabledForPlayer').length, 1);
  assert.equal(layout.dispatchClick(0, 's2_btn_0'), true);
  assert.equal(clicks, 1, 'B must not inherit A disabled state');
  fresh.setDisabled('s2_btn_0', true);
  const n = h.invokes.length;
  h.fireDisconnect(a);
  old.setText('s2_dialog_title', 'wrong'); old.cursor(false); old.forget();
  assert.equal(h.invokes.length, n, 'retained A view and disconnect must not target B');
  fresh.setText('s2_dialog_title', 'same');
  assert.equal(h.invokes.length, n, 'A disconnect must not clear B diff cache');
  assert.equal(layout.dispatchClick(0, 's2_btn_0'), false, 'B disabled state survives');
  fresh.cursor(false);
  assert.equal(h.invokes.at(-1).args[1], false, 'B retains its own cursor lease');
  assert.notEqual(old, fresh);
});

test("retained HUD views expose connection validity while fresh slot lookups adopt later cache epochs", () => {
  const h = makeHost();
  const ui = h.armPlugin(); h.ctx.__s2_ctx_arm(); h.fireActive(0);
  const layout = ui.probe();
  const forgotten = layout.forSlot(0);
  assert.equal(forgotten.isValid(), true);
  forgotten.forget();
  assert.equal(forgotten.isValid(), true, "low-level validity follows the client lifetime");
  assert.notEqual(layout.forSlot(0), forgotten, "forget still returns a fresh cache wrapper");
  assert.equal(forgotten.isValid(), true, "a fresh same-client lookup does not invent a reconnect");
  assert.equal(forgotten.setText("s2_dialog_title", "still connected"), null);

  const replaced = layout.forSlot(0);
  h.created.at(-1).live = false;
  layout.ensure();
  assert.equal(replaced.isValid(), true, "low-level views can drive a replacement layout for the same client");
  assert.equal(layout.forSlot(0).isValid(), true);
});

test("UiResult and low-level tryShow expose a discriminated public contract", () => {
  const diagnostics = compileUiContract(`
import { CustomHudLayout, type HudPlayer, type UiErrorCode, type UiResult, type UiStatus } from "@s2script/cs2";
declare const player: HudPlayer;
const layout = CustomHudLayout.probe();
const direct: UiResult<void> = layout.tryShow(1, "panel", { cursor: true });
const bound: UiResult<void> = player.tryShow("panel");
const status: UiStatus = layout.status();
if (direct.ok) {
  const value: void = direct.value;
} else {
  const code: UiErrorCode = direct.error.code;
  const message: string = direct.error.message;
}
void bound; void status;
`);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => repoRoot,
    getCanonicalFileName: name => name,
    getNewLine: () => "\n",
  }));
});

test("UiResult rejects invalid codes and value types", () => {
  const diagnostics = compileUiContract(`
import type { HudPlayer, UiErrorCode, UiResult } from "@s2script/cs2";
const invalid: UiErrorCode = "NoSuchUiError";
const wrongVoid: UiResult<void> = { ok: true, value: 1 };
const wrongPlayer: UiResult<HudPlayer> = { ok: true, value: undefined };
void invalid; void wrongVoid; void wrongPlayer;
`);
  assert.ok(diagnostics.length >= 3, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => repoRoot,
    getCanonicalFileName: name => name,
    getNewLine: () => "\n",
  }));
  assert.ok(diagnostics.every(diagnostic => diagnostic.code === 2322), "all rejected assignments are type mismatches");
});

test("exclusive focus is an additive high-level public option", () => {
  const diagnostics = compileUiContract(`
import { hudkit, type UiFocusOptions, type Modal, type Dashboard } from "@s2script/cs2";
declare const modal: Modal; declare const dashboard: Dashboard;
const focus: UiFocusOptions = { mode: "exclusive", priority: -2147483648 };
modal.open(1, { focus }); modal.forSlot(1).tryOpenResult({ focus }); modal.tryOpen(1, { focus });
dashboard.open(1, { focus }); dashboard.forSlot(1).tryOpenResult({ focus });
hudkit.motd(1, { title: "M", focus });
`);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => repoRoot, getCanonicalFileName: name => name, getNewLine: () => "\n",
  }));
});

test("focus types reject unsupported modes and misspelled fields", () => {
  const diagnostics = compileUiContract(`
import { hudkit, type UiFocusOptions, type Modal, type Dashboard } from "@s2script/cs2";
declare const m: Modal; declare const d: Dashboard;
const wrong: UiFocusOptions = { mode: "shared" };
m.open(1, { focus: { mode: "exclusive", priorty: 1 } });
d.open(1, { focus: { mode: "steal" } });
hudkit.motd(1, { title: "M", focus: { mode: "exclusive", priority: "1" } });
`);
  assert.equal(diagnostics.length, 4);
});

test("component invalidation and last-update results are additive public APIs", () => {
  const diagnostics = compileUiContract(`
import type { Modal, ModalView, Dashboard, DashboardView, UiResult } from "@s2script/cs2";
declare const modal: Modal; declare const modalView: ModalView;
declare const dashboard: Dashboard; declare const dashboardView: DashboardView;
modal.invalidate(); modal.invalidate(1); modalView.invalidate();
dashboard.invalidate(); dashboard.invalidate(1); dashboardView.invalidate();
const modalResult: UiResult<void> | null = modalView.lastUpdateResult();
const dashResult: UiResult<void> | null = dashboardView.lastUpdateResult();
void modalResult; void dashResult;
`);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => repoRoot, getCanonicalFileName: name => name, getNewLine: () => "\n",
  }));
});

test("literal layout buttons constrain disposable subscriptions while dynamic arrays remain open", () => {
  const diagnostics = compileUiContract(`
import { CustomHudLayout, hudkit, type OwnedDashboard, type UiResult, type UiSubscription, type UiSurfaceHandle } from "@s2script/cs2";
const literal = CustomHudLayout.create({
  addons: ["1"], resource: "panorama/layout/custom_game/x.xml", buttons: ["accept", "cancel"]
});
const sub: UiSubscription = literal.subscribeClick("accept", () => {}); sub.dispose();
const dynamicButtons: readonly string[] = getButtons();
CustomHudLayout.create({ addons: ["1"], resource: "panorama/layout/custom_game/y.xml", buttons: dynamicButtons })
  .subscribeClick("runtime-id", () => {});
const player = hudkit.forSlot(1);
const toast: UiResult<UiSurfaceHandle> = player.tryOwnToast({ title: "T" });
const banner: UiResult<UiSurfaceHandle> = player.tryOwnBanner({ text: "B" });
const callout: UiResult<UiSurfaceHandle> = player.tryOwnCallout({ message: "C" });
const motd: UiResult<UiSurfaceHandle> = player.tryOwnMotd({ title: "M" });
const dashboard: UiResult<OwnedDashboard> = hudkit.tryOwnDashboard({
  title: "D", tabs: [{ id: "main", title: "Main" }], rows: () => []
});
declare function getButtons(): readonly string[];
void toast; void banner; void callout; void motd; void dashboard;
`);
  assert.equal(diagnostics.length, 0, ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: () => repoRoot, getCanonicalFileName: name => name, getNewLine: () => "\n",
  }));
});

test("literal layout subscriptions reject undeclared button ids", () => {
  const diagnostics = compileUiContract(`
import { CustomHudLayout } from "@s2script/cs2";
const layout = CustomHudLayout.create({
  addons: ["1"], resource: "panorama/layout/custom_game/x.xml", buttons: ["accept", "cancel"]
});
layout.subscribeClick("accpet", () => {});
`);
  assert.equal(diagnostics.length, 1);
  assert.equal(diagnostics[0].code, 2345);
});
