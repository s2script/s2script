// PointScript: a point_script entity running a cs_script (CS2's own in-game JavaScript), spawned
// at runtime, driven by RunScriptInput, and with its global variables readable and writable as
// JSON copies through the game's own script VM (__s2_ent_script_get / __s2_ent_script_set).
(function () {
  var cs2 = globalThis.__s2pkg_cs2;
  if (!cs2) return;
  var CLASS = "point_script";

  function entityApi() { return globalThis.__s2pkg_entity; }
  function live(ref) { return !!ref && typeof ref.isValid === "function" && ref.isValid(); }

  // The keyvalue / manifest path of a script: "scripts/x.vjs". Accepts the source name (.js) and
  // the compiled resource name (.vjs_c) too, since both are what authors have on disk.
  function scriptPath(script) {
    if (typeof script !== "string" || !script) throw new TypeError("PointScript: script must be a non-empty string");
    var p = script.replace(/\\/g, "/");
    if (/\.vjs_c$/i.test(p)) p = p.slice(0, -2);
    else if (/\.js$/i.test(p)) p = p.slice(0, -3) + ".vjs";
    return p;
  }
  function varName(name) {
    if (typeof name !== "string" || !name) throw new TypeError("PointScript: variable name must be a non-empty string");
    return name;
  }
  function triple(v, what) {
    if (v === undefined || v === null) return null;
    if (Array.isArray(v) && v.length === 3) return [+v[0], +v[1], +v[2]];
    if (typeof v.x === "number") return [v.x, v.y, v.z];
    throw new TypeError("PointScript.spawn: " + what + " must be a Vector, {x,y,z} or [x,y,z]");
  }

  function PointScript(ref) {
    Object.defineProperty(this, "ref", { value: ref, enumerable: true });
  }
  PointScript.prototype.isValid = function () { return live(this.ref); };
  PointScript.prototype.input = function (handler, activator) {
    if (typeof handler !== "string" || !handler || !this.isValid()) return false;
    return !!this.ref.acceptInput("RunScriptInput", handler, activator || undefined);
  };
  PointScript.prototype.get = function (name) {
    name = varName(name);
    if (!this.isValid()) return undefined;
    var json = __s2_ent_script_get(this.ref.index, this.ref.id, name);
    if (typeof json !== "string") return undefined;
    try { return JSON.parse(json); } catch (_) { return undefined; }
  };
  PointScript.prototype.set = function (name, value) {
    name = varName(name);
    if (value === undefined || typeof value === "function" || typeof value === "symbol") return false;
    var json;
    try { json = JSON.stringify(value); } catch (_) { return false; }
    if (typeof json !== "string" || !this.isValid()) return false;
    return __s2_ent_script_set(this.ref.index, this.ref.id, name, json) === true;
  };
  PointScript.prototype.remove = function () { return live(this.ref) && !!this.ref.remove(); };

  PointScript.path = scriptPath;
  PointScript.precache = function (pc, script) {
    if (!pc || typeof pc.add !== "function") throw new TypeError("PointScript.precache: pass the PrecacheContext OnPrecache(pc) receives");
    return !!pc.add(scriptPath(script));
  };
  PointScript.spawn = function (script, opts) {
    opts = opts || {};
    var kv = { cs_script: scriptPath(script) };
    if (opts.targetname !== undefined) kv.targetname = String(opts.targetname);
    var extra = opts.keyvalues || {};
    for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) kv[k] = extra[k];
    var origin = triple(opts.origin, "origin");
    var angles = triple(opts.angles, "angles");
    var ent = entityApi();
    var ref = ent.createEntity(CLASS);
    if (!ref) return null;
    if ((origin || angles) && !ref.teleport(origin, angles)) { ref.remove(); return null; }
    if (!ref.spawn(kv)) { ref.remove(); return null; }
    return new PointScript(ref);
  };
  PointScript.from = function (ref) {
    if (!live(ref)) return null;
    var all = entityApi().Entity.findByClass(CLASS);
    for (var i = 0; i < all.length; i++) {
      if (all[i].index === ref.index && all[i].id === ref.id) return new PointScript(ref);
    }
    return null;
  };
  PointScript.find = function (targetname) {
    var out = [];
    if (typeof targetname !== "string" || !targetname) return out;
    var all = entityApi().Entity.findByClass(CLASS);
    for (var i = 0; i < all.length; i++) {
      if (all[i].name === targetname) out.push(new PointScript(all[i]));
    }
    return out;
  };
  PointScript.all = function () {
    return entityApi().Entity.findByClass(CLASS).map(function (ref) { return new PointScript(ref); });
  };

  cs2.PointScript = PointScript;
})();
