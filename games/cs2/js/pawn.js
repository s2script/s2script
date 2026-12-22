// @s2script/cs2 — the injected game package. CS2 identifiers live ONLY in this file (never in core).
// The generated field accessors (schema.generated.js) run BEFORE this file (concatenated ahead of it by
// scripts/package-addon.sh) and set globalThis.__s2pkg_cs2_schema; this file applies the generated
// CCSPlayerPawn accessors to Pawn.prototype and keeps the behavioral entry point (Pawn.forSlot).
// Offsets are resolved live (Slice 3) and cached by the core OffsetCache; nothing is baked.
(function () {
  var EntityRef = __s2require("@s2script/sdk/entity").EntityRef;
  var schema = globalThis.__s2pkg_cs2_schema;   // set by schema.generated.js
  var Weapon = globalThis.__s2pkg_cs2.Weapon;   // set by weapon.js (concatenated before this file)

  // --- A5b: engine calls this game package DECLARES (games/cs2/gamedata/game.cs2.jsonc `calls`) ---
  // The descriptors are registered by the HOST at Load — the shim hands core gamedata/cs2's merged
  // view — under the game package's own reserved owner id. This file never declares one and a
  // plugin cannot: the natives below take a call NAME only, exactly like @s2script/sdk/unsafe's
  // Engine.call, and core supplies the owner. `engineCall(name)` therefore guards ONCE and hands
  // back a plain callable or null, so a descriptor that failed a load-time gate degrades to a
  // no-op the caller can test for, with engineCallStatus(name) naming why.
  //
  // Older core: the natives are absent, every call reports unavailable, and nothing throws.
  //
  // EVERY RULE THE DESCRIPTORS CANNOT EXPRESS IS BELOW, AND EVERY ONE OF THEM IS PINNED. The bounds,
  // the hardcoded arguments, the two drains and their dedupe/consume-before-call/re-check
  // properties, the SwitchTeam->ChangeTeam route and the two null guards a descriptor inverts are
  // tested against the REAL shipped bundle in packages/sdk/test/cs2-engine-calls.test.mjs (offline,
  // over recording fakes — no engine required). These used to be C++/Rust rules with core-side
  // tests; the ops are gone, so that file is where they live now. Change one here, change it there.
  function engineCallStatus(name) {
    return typeof __s2_game_call_status === "function"
      ? __s2_game_call_status(name)
      : "this host is too old to declare game-package engine calls";
  }
  function engineCall(name) {
    if (typeof __s2_game_call_ready !== "function" || !__s2_game_call_ready(name)) return null;
    // A receiverless descriptor (a static engine function) takes NO leading `self` — shifting one
    // off would silently eat the first real argument.
    if (__s2_game_call_receiverless(name)) {
      return function () {
        return __s2_game_call_invoke(name, 0, 0, Array.prototype.slice.call(arguments));
      };
    }
    return function () {
      var args = Array.prototype.slice.call(arguments);
      var self = args.shift();
      // The receiver is an EntityRef, or anything backed by one (Pawn / Player / Weapon all carry
      // `.ref`). Nothing else is accepted: the (index, id) pair is what core gates against the
      // host's books, and a raw pointer never crosses.
      //
      // ASYMMETRY WORTH KNOWING: only the RECEIVER is unwrapped this way. A declared `entity`
      // ARGUMENT is read by core straight off the value's own `.index`/`.id`, so it must be an
      // EntityRef — pass `pawn.ref`, not `pawn`. A wrapper object there silently packs as
      // "no entity" and the engine gets a nullptr.
      var ref = self && (self.ref || self);
      if (!ref || typeof ref.index !== "number") return null;   // no receiver -> no-op
      return __s2_game_call_invoke(name, ref.index, ref.id, args);
    };
  }
  // The eleven descriptors games/cs2/gamedata/game.cs2.jsonc declares, resolved ONCE here. Resolution is a
  // load-time fact — the shim resolves + validates every descriptor at Load and never retries — so a
  // per-call `engineCall()` would re-derive the same answer on every slay(). Each is a plain callable
  // or `null`; the typed wrappers below test for null and degrade to their documented no-op/false,
  // and `__s2pkg_cs2_calls.status(name)` names why any of them is null on a live server.
  var callCommitSuicide    = engineCall("commitSuicide");
  var callChangeTeam       = engineCall("changeTeam");
  var callSwitchTeam       = engineCall("switchTeam");
  var callTerminateRound   = engineCall("terminateRound");
  var callRespawn          = engineCall("respawn");
  var callSetPawn          = engineCall("setPawn");
  var callGiveNamedItem    = engineCall("giveNamedItem");
  var callRemovePlayerItem = engineCall("removePlayerItem");
  var callDropWeapon       = engineCall("dropWeapon");
  var callGetPlayerMaxSpeed = engineCall("getPlayerMaxSpeed");
  var callGoToIntermission = engineCall("goToIntermission");
  var grenadeCalls = {
    hegrenade: [engineCall("emitHEGrenade"), 44],
    flashbang: [engineCall("emitFlashbang"), 43],
    smokegrenade: [engineCall("emitSmokeGrenade"), 45],
    molotov: [engineCall("emitMolotov"), 46],
    decoy: [engineCall("emitDecoy"), 47],
  };
  var callSetItemAttribute = engineCall("setItemAttribute");
  var callGetMapGroupMapList = engineCall("getMapGroupMapList");

  // Internal namespace, same idiom as __s2pkg_cs2_schema / __s2pkg_cs2_nav: NOT part of the
  // @s2script/cs2 public surface. `status` is here so an operator can ask a live server WHY a game
  // call is unavailable, and `call` so a future descriptor needs no new plumbing.
  globalThis.__s2pkg_cs2_calls = {
    call: engineCall,
    status: engineCallStatus,
    // weapon.js is concatenated BEFORE this file, so it cannot capture a callable at evaluation
    // time. It reads this one at CALL time instead, which is why the descriptor is published here.
    removePlayerItem: callRemovePlayerItem,
    setItemAttribute: callSetItemAttribute,
  };

  function warn(msg) { if (globalThis.console) console.log("[s2script] " + msg); }

  function Pawn(ref) { this.ref = ref; }
  if (schema) schema.applyAccessors(Pawn.prototype, "CCSPlayerPawn");   // health, friction, controller, ...
  var nav = globalThis.__s2pkg_cs2_nav;   // set by nav.generated.js (concatenated ahead of pawn.js)
  if (nav) nav.applyNav(Pawn.prototype, "CCSPlayerPawn");   // sceneNode, weaponServices, movementServices, aimPunchServices

  // --- Slice 5C.2: the Player (controller) model ---
  // Every public EntityRef operation needs an argument plan: inherited methods may read id
  // before converting values or reading arrays/refs. Normalize those inputs completely, then
  // check the connection, then call the ordinary entity API with inert primitive arguments.
  var playerRefArgs = {};
  function refNumbers(args) { return Array.prototype.map.call(args, Number); }
  function refPath(path) { return Array.prototype.map.call(path || [], Number); }
  function refVector(value) { return value ? [Number(value[0]), Number(value[1]), Number(value[2])] : null; }
  function refIdentity(value) { return value ? { index: Number(value.index), id: Number(value.id) } : null; }
  function refPlan(names, normalize) { names.split(" ").forEach(function (name) { playerRefArgs[name] = normalize; }); }
  function refNone() { return []; }
  refPlan("isValid identityFlags remove activateCollision", refNone);
  refPlan("readInt32 readFloat32 readBool readInt8 readInt16 readUInt8 readUInt16 readUInt32 readUInt64 readInt64 readFloat64 readHandle readString readFloats readVector readQAngle writeInt32 writeFloat32 writeInt8 writeInt16 writeUInt8 writeUInt16 writeUInt32 notifyStateChanged clearIdentityFlags setGravityScale setModelScale", refNumbers);
  refPlan("writeBool", function (a) { return [Number(a[0]), !!a[1]]; });
  refPlan("writeString", function (a) { return [Number(a[0]), Number(a[1]), String(a[2])]; });
  refPlan("readInt32Via readInt8Via readInt16Via readUInt8Via readUInt16Via readUInt32Via readFloat32Via readBoolVia readUInt64Via readInt64Via readHandleVia readVectorChain readQAngleChain", function (a) { return [refPath(a[0]), Number(a[1])]; });
  refPlan("writeInt32Via writeFloat32Via readFloatsChain", function (a) { return [refPath(a[0]), Number(a[1]), Number(a[2])]; });
  refPlan("writeBoolVia", function (a) { return [refPath(a[0]), Number(a[1]), !!a[2]]; });
  refPlan("readHandleVector", function (a) { return [refPath(a[0]), Number(a[1]), a[2] == null ? 64 : Number(a[2])]; });
  // gather writes INTO `out`, so the caller's typed arrays pass through by identity (a typed array
  // has no user getters to run); anything else becomes an empty array the native rejects (-2).
  refPlan("gather", function (a) {
    return [a[0] instanceof Int32Array ? a[0] : new Int32Array(0),
      a[1] instanceof Float64Array ? a[1] : new Float64Array(0), a[2] == null ? 0 : Number(a[2])];
  });
  refPlan("setModel stopSound lookupBone lookupAttachment", function (a) { return [String(a[0])]; });
  refPlan("getBoneTransform getAttachment", refNumbers);
  refPlan("setBodyGroupByName", function (a) { return [String(a[0]), Number(a[1])]; });
  refPlan("teleport", function (a) { return [refVector(a[0]), refVector(a[1]), refVector(a[2])]; });
  refPlan("applyAbsVelocityImpulse", function (a) { return [refVector(a[0])]; });
  refPlan("acceptInput", function (a) { return [String(a[0]), a[1] == null ? "" : String(a[1]), refIdentity(a[2]), refIdentity(a[3]), Number(a[4] || 0)]; });
  refPlan("takeDamage", function (a) {
    var o = a[1];
    if (o == null || typeof o !== "object") return [Number(a[0])];
    return [Number(a[0]), {
      attacker: refIdentity(o.attacker && o.attacker.ref ? o.attacker.ref : o.attacker),
      inflictor: refIdentity(o.inflictor && o.inflictor.ref ? o.inflictor.ref : o.inflictor),
      ability: refIdentity(o.ability && o.ability.ref ? o.ability.ref : o.ability),
      damageType: Number(o.damageType || 0), force: refVector(o.force), position: refVector(o.position),
    }];
  });
  refPlan("spawn", function (a) {
    var kv = a[0];
    if (kv == null || typeof kv !== "object") return [kv];
    var copy = Object.create(null);
    Object.keys(kv).forEach(function (key) { copy[key] = kv[key]; });
    return [copy]; // spawn rejects non-primitive values; never coerces them
  });
  function staleRefResult(method) {
    if (method === "notifyStateChanged") return undefined;
    if (method === "readHandleVector") return [];
    if (method === "gather" || method === "lookupBone") return -1;
    if (method === "lookupAttachment") return 0;
    if (method === "getBoneTransform" || method === "getAttachment") return null;
    return method.indexOf("read") === 0 || method === "identityFlags" || method === "clearIdentityFlags" ? null : false;
  }
  // One guard class serves every Player. The connection check, the argument plans and the id
  // accessor sit on the shared prototype, and a guard holds only its controller ref and its
  // client. A Player that carried its own copy of the method inventory cost 33 us and 12 KB to
  // build and had a hidden class of its own, so each one was old-generation garbage.
  class GuardedRef {
    #ref; #client;
    constructor(ref, client) { this.index = ref.index; this.#ref = ref; this.#client = client; }
    // Preallocated controllers survive reconnect, so a retired connection reads as no entity.
    get id() { return GuardedRef.#is(this) && this.#client.isValid() ? this.#ref.id : 0; }
    static clientOf(guard) { return guard.#client; }
    // Class code is strict: a detached call arrives with `this` undefined (or a primitive), and
    // `#client in` throws on anything that is not an object. Those receivers fail closed instead.
    static #is(value) { return value !== null && typeof value === "object" && #client in value; }
    static {
      Object.setPrototypeOf(GuardedRef.prototype, EntityRef.prototype);
      Object.getOwnPropertyNames(EntityRef.prototype).forEach(function (method) {
        var desc = Object.getOwnPropertyDescriptor(EntityRef.prototype, method);
        if (method === "constructor" || typeof desc.value !== "function") return;
        var call = desc.value, normalize = playerRefArgs[method];
        function guarded() {
          var client = GuardedRef.#is(this) ? this.#client : null;
          if (!normalize) throw new Error("Player.ref: unsupported EntityRef method " + method);
          if (!client || !client.isValid()) return staleRefResult(method);
          var args = normalize(arguments);
          if (!client.isValid()) return staleRefResult(method);
          return call.apply(this, args);
        }
        // Number arguments are already inert: nothing can run between the connection check and
        // the call, so the schema accessors (one or two numbers) skip the argument copy.
        var entry = guarded;
        if (normalize === refNone) {
          entry = function () {
            if (!GuardedRef.#is(this)) return guarded.apply(this, arguments);
            return this.#client.isValid() ? call.call(this) : staleRefResult(method);
          };
        } else if (normalize === refNumbers) {
          entry = function (a, b) {
            var n = arguments.length;
            if (n < 1 || n > 2 || typeof a !== "number" || (n === 2 && typeof b !== "number") || !GuardedRef.#is(this)) {
              return guarded.apply(this, arguments);
            }
            if (!this.#client.isValid()) return staleRefResult(method);
            return n === 1 ? call.call(this, a) : call.call(this, a, b);
          };
        }
        Object.defineProperty(GuardedRef.prototype, method, { value: entry });
      });
    }
  }
  function Player(ref) {
    var Client = globalThis.__s2pkg_clients.Client;
    // Generated schema/nav views retain this root.
    this.ref = new GuardedRef(ref, new Client(ref.isValid() ? ref.index - 1 : -1));
  }
  Object.defineProperty(Player.prototype, "_client", {
    get: function () { return GuardedRef.clientOf(this.ref); },
  });
  if (schema) schema.applyAccessors(Player.prototype, "CCSPlayerController");  // team, score, ping, ...
  // Controller-sourced pointer-chain wrappers (matchStats). Separate call from the pawn's: applyNav
  // keys on the SOURCE class, so a controller target is invisible unless the controller proto asks.
  if (nav) nav.applyNav(Player.prototype, "CCSPlayerController");

  // slot is 0-based (CPlayerSlot); the controller entity index is slot+1.
  Object.defineProperty(Player.prototype, "slot", {
    get: function () { return this.ref.index - 1; }, enumerable: true, configurable: true,
  });

  // player.observerTarget / observerMode — who a dead or spectating player is watching, through the
  // controller's m_hObserverPawn -> m_pObserverServices -> m_hObserverTarget (books-gated adopt at
  // both handle hops). null/-1 for a living player (no observer pawn) or when nothing resolves.
  function observerPawnRef(player) {
    var off = __s2_schema_offset("CCSPlayerController", "m_hObserverPawn");
    return off < 0 ? null : player.ref.readHandle(off);
  }
  Object.defineProperty(Player.prototype, "observerTarget", {
    get: function () {
      var obs = observerPawnRef(this);
      var svc = __s2_schema_offset("CBasePlayerPawn", "m_pObserverServices");
      var tgt = __s2_schema_offset("CPlayer_ObserverServices", "m_hObserverTarget");
      if (!obs || svc < 0 || tgt < 0) return null;
      var t = obs.readHandleVia([svc], tgt);
      return t ? new Pawn(t) : null;
    }, enumerable: true, configurable: true,
  });
  Object.defineProperty(Player.prototype, "observerMode", {
    get: function () {
      var obs = observerPawnRef(this);
      var svc = __s2_schema_offset("CBasePlayerPawn", "m_pObserverServices");
      var mode = __s2_schema_offset("CPlayer_ObserverServices", "m_iObserverMode");
      if (!obs || svc < 0 || mode < 0) return -1;
      var v = obs.readUInt8Via([svc], mode);
      return v === null ? -1 : v;
    }, enumerable: true, configurable: true,
  });

  // player.pawn -> the typed body via m_hPlayerPawn (shadows the raw generated `pawn` = m_hPawn).
  Object.defineProperty(Player.prototype, "pawn", {
    get: function () {
      var off = __s2_schema_offset("CCSPlayerController", "m_hPlayerPawn");
      if (off < 0) return null;
      var h = this.ref.readHandle(off);
      return h ? new Pawn(h) : null;
    }, enumerable: true, configurable: true,
  });

  // player.isControllingBot / controlledBotPawn — Valve's CSPlayerController.IsControllingBot and
  // GetControlledBotPawn (Nov 5 2026 map scripting). Both bindings read schema fields only: the
  // controller's m_bControllingBot, and its current pawn m_hPawn, which is the bot's body for as long
  // as the takeover lasts (m_hPlayerPawn, and so player.pawn, stays the player's own pawn).
  Object.defineProperty(Player.prototype, "isControllingBot", {
    get: function () { return this.controllingBot === true; }, enumerable: true, configurable: true,
  });
  Object.defineProperty(Player.prototype, "controlledBotPawn", {
    get: function () {
      if (this.controllingBot !== true) return null;
      var off = __s2_schema_offset("CBasePlayerController", "m_hPawn");
      if (off < 0) return null;
      var h = this.ref.readHandle(off);
      return h ? new Pawn(h) : null;
    }, enumerable: true, configurable: true,
  });

  var MAX_PLAYERS = 64;
  // CS2 pre-allocates all 64 controller entities, so isValid() (entity-exists) does NOT distinguish an
  // occupied slot from an empty one (m_iConnected reads 0 for both; verified live). The clean, schema-readable
  // occupancy signal is that an occupied slot's controller has a valid player pawn (m_hPlayerPawn). This yields
  // in-game (spawned) players; connected-but-pawnless (dead/spectating) is deferred to the engine-identity/
  // connection follow. Offsets stay live-resolved (layout-is-data).
  // m_hPlayerPawn's offset, looked up once it resolves (a miss is retried: gamedata may load later).
  var pawnHandleOff = -1;
  function pawnHandleOffset() {
    if (pawnHandleOff < 0) pawnHandleOff = __s2_schema_offset("CCSPlayerController", "m_hPlayerPawn");
    return pawnHandleOff;
  }
  Player.fromSlot = function (slot) {
    var idx = slot + 1;                                          // controller entity index
    var ref = new EntityRef(idx, __s2_ent_id_for_index(idx));
    if (!ref.isValid()) return null;                            // the controller entity must exist
    var poff = pawnHandleOffset();
    if (poff < 0 || ref.readHandle(poff) === null) return null; // occupied iff the controller has a live pawn
    return new Player(ref);
  };
  Player.all = function () {
    var out = [];
    for (var s = 0; s < MAX_PLAYERS; s++) { var p = Player.fromSlot(s); if (p) out.push(p); }
    return out;
  };

  // --- Slice 5D.2: engine identity (the connected/pawnless follow promised at Player.fromSlot) ---
  // player.userId — the engine user-id (NOT a schema field); -1 if unassigned/absent.
  Object.defineProperty(Player.prototype, "userId", {
    get: function () { return this._client.userId; },
    enumerable: true, configurable: true,
  });
  // player.steamId — the client's SteamID64 as a decimal string (engine identity, NOT a schema field);
  // "0" for bots / unauthenticated.
  Object.defineProperty(Player.prototype, "steamId", {
    get: function () { return this._client.steamId; },
    enumerable: true, configurable: true,
  });
  // Construct a Player from a slot when the CONTROLLER entity is valid — pawn NOT required
  // (unlike Player.fromSlot, which pawn-gates for the in-game-only Player.all()).
  Player._fromSlotUnchecked = function (slot) {
    var idx = slot + 1;                                          // controller entity index
    var ref = new EntityRef(idx, __s2_ent_id_for_index(idx));
    return ref.isValid() ? new Player(ref) : null;
  };
  // Player.fromUserId(userId) — engine-userid lookup -> Player (pawnless-safe), or null.
  Player.fromUserId = function (userId) {
    var slot = __s2_client_find_by_userid(userId | 0);
    return slot < 0 ? null : Player._fromSlotUnchecked(slot);
  };
  // Player.allConnected() — every CONNECTED player regardless of pawn (the pawnless enumeration),
  // complementing the pawn-gated Player.all(). Uses the engine client list as the occupancy oracle.
  Player.allConnected = function () {
    var out = [];
    for (var s = 0; s < MAX_PLAYERS; s++) {
      if (__s2_client_connected(s)) { var p = Player._fromSlotUnchecked(s); if (p) out.push(p); }
    }
    return out;
  };

  // player.kick(reason?) — disconnect this player (engine KickClient via the client_kick op).
  Player.prototype.kick = function (reason) {
    this._client.kick(reason == null ? "Kicked by admin" : reason);
  };

  // player.setName(name) — overwrite the player's display name (m_iszPlayerName on the controller).
  // Offset live-resolved via __s2_schema_offset (never baked); notifyStateChanged propagates the write.
  // Returns true on success, false if the field is unresolved or the ref is stale.
  Player.prototype.setName = function (name) {
    var off = __s2_schema_offset("CBasePlayerController", "m_iszPlayerName");
    if (off < 0) return false;
    var ok = this.ref.writeString(off, 128, String(name));
    if (ok) this.ref.notifyStateChanged(off);
    return ok;
  };

  // player.changeTeam(team) — move this player's controller between teams (Spectator=1/T=2/CT=3) via the
  // self-resolved CCSPlayerController::ChangeTeam (the `changeTeam` descriptor; serial-gated by the
  // receiver, so a stale ref is a no-op). The 0..3 bound (Unassigned/Spectator/T/CT) is enforced HERE:
  // it used to live in the shim op, and a `calls` descriptor has no way to reject an argument.
  Player.prototype.changeTeam = function (team) {
    var t = team | 0;
    if (t < 0 || t > 3) return;               // Unassigned/Spectator/T/CT only
    if (!callChangeTeam) return;
    callChangeTeam(this, t);
  };
  // player.spectate() — move this player to the Spectator team (SM parity; = changeTeam(1)).
  Player.prototype.spectate = function () { this.changeTeam(1); };

  // player.switchTeam(team) — NON-LETHAL move between T(2)/CT(3) via the self-resolved
  // CCSPlayerController::SwitchTeam: the player stays alive and keeps weapons (vs changeTeam =
  // jointeam semantics). The engine MAY respawn the pawn — re-resolve player.pawn next frame before
  // pawn writes.
  //
  // ORDER MATTERS, and it is the shim op's order verbatim: bound FIRST, then route, then this
  // descriptor's own readiness. team <= 1 (None/Spectator) goes through ChangeTeam because the engine
  // SwitchTeam is CS:GO-lineage T/CT-only (CSSharp/SwiftlyS2 parity) — and routing BEFORE the
  // readiness test is what keeps switchTeam(1) working when SwitchTeam is degraded but ChangeTeam is
  // not. No `calls` construct expresses a dispatch between two descriptors; this is why it is code.
  Player.prototype.switchTeam = function (team) {
    var t = team | 0;
    if (t < 0 || t > 3) return;               // Unassigned/Spectator/T/CT only
    if (t <= 1) { this.changeTeam(t); return; }
    if (!callSwitchTeam) return;
    callSwitchTeam(this, t);
  };

  // player.respawn() — SetPawn then Respawn, same frame (SwiftlyS2/CSSharp sequence). Synchronous:
  // player_spawn runs other plugins before this returns. A player_spawn handler that respawns again
  // no-ops on pawnIsAlive. Same-hook skip covers a hook that re-enters itself.
  Player.prototype.respawn = function () {
    if (this.pawnIsAlive === true) return false;
    if (!callRespawn || !callSetPawn) return false;
    if (!this.ref.isValid()) return false;
    var pawn = this.pawn;
    if (pawn) callSetPawn(this, pawn.ref, true, false, false, false);
    callRespawn(this);
    return true;
  };

  // SourceMod multi-target filters (ProcessTargetString's "@" strings). Each filter selects from
  // the CONNECTED players (pawnless-safe, like SM's in-game set). `label`/`fallback` name the group
  // for an activity line (SM's tn_is_ml target_name): the phrase key is translated when the
  // operator's phrase files define it, else the English fallback is used. @ct/@t/@spec are CS2's
  // team numbers (Spectator=1/T=2/CT=3), which is why this table lives in the game package.
  // The body a player is playing as right now: the bot's pawn during a bot takeover (m_hPawn),
  // else their own (m_hPlayerPawn, which stays their dead pawn for the whole takeover).
  function activePawn(p) {
    if (p.controllingBot === true) return p.controlledBotPawn;
    return Pawn.forSlot(p.slot);
  }
  // Alive = their own pawn is alive, or they are playing a living bot. m_bPawnIsAlive alone would
  // count a takeover player as dead while they are still in the round.
  function isAlive(p) {
    if (p.pawnIsAlive === true) return true;
    if (p.controllingBot !== true) return false;
    var bot = p.controlledBotPawn;
    var hp = bot ? bot.health : null;
    return typeof hp === "number" && hp > 0;
  }
  function isBot(p) { return p._client.isBot === true; }
  function onTeam(t) { return function (p) { return p.teamNum === t; }; }
  var TARGET_FILTERS = {
    "@all":    { pick: function () { return true; },          label: "Target All Players",       fallback: "all players" },
    "@alive":  { pick: isAlive,                                 label: "Target All Alive",         fallback: "all alive players" },
    "@dead":   { pick: function (p) { return !isAlive(p); },  label: "Target All Dead",          fallback: "all dead players" },
    "@bots":   { pick: isBot,                                   label: "Target All Bots",          fallback: "all bots" },
    "@humans": { pick: function (p) { return !isBot(p); },    label: "Target All Humans",        fallback: "all humans" },
    "@!me":    { pick: null, /* caller-relative, below */      label: "Target All But Yourself",  fallback: "all players but yourself" },
    "@ct":     { pick: onTeam(3),                               label: "Target Counter-Terrorists", fallback: "all Counter-Terrorists" },
    "@t":      { pick: onTeam(2),                               label: "Target Terrorists",        fallback: "all Terrorists" },
    "@spec":   { pick: onTeam(1),                               label: "Target Spectators",        fallback: "all spectators" },
  };
  // Published for Activity.targetName (core reads it by pattern; the dependency points game -> core).
  var labels = {};
  for (var fk in TARGET_FILTERS) labels[fk] = { key: TARGET_FILTERS[fk].label, fallback: TARGET_FILTERS[fk].fallback };
  globalThis.__s2_target_labels = Object.freeze(labels);

  // @aim: the connected player whose pawn the caller's crosshair is on (SM's @aim). The trace starts
  // from the body the caller is playing (activePawn: the bot's pawn during a takeover). The hit is
  // matched against each player's OWN pawn (m_hPlayerPawn), which is what player.pawn returns, so
  // the player handed back is the one whose pawn commands (slay, slap, freeze) act on the body that
  // was hit: a taken-over bot's body resolves to the bot, never to the human whose player.pawn is
  // still their corpse. Matching the ref (index + host id) rather than reading m_hController off
  // whatever was hit means a non-pawn hit can never be misread as a player. A caller with no living
  // body (dead, spectating) has no crosshair in the world and gets nothing.
  function aimTarget(callerSlot) {
    var caller = Player._fromSlotUnchecked(callerSlot);
    if (!caller || !isAlive(caller) || !globalThis.__s2pkg_trace) return [];
    var mine = activePawn(caller);
    var hit = mine ? mine.aimTrace() : null;
    var ent = hit && hit.didHit ? hit.entity : null;
    if (!ent) return [];
    var conn = Player.allConnected();
    for (var i = 0; i < conn.length; i++) {
      if (conn[i].slot === callerSlot) continue;
      var pw = Pawn.forSlot(conn[i].slot);
      if (pw && pw.ref.index === ent.index && pw.ref.id === ent.id) return [conn[i]];
    }
    return [];
  }

  // Player.target(pattern, callerSlot, filterImmunity) -> Player[] — SM target-string resolution.
  //   "#<userid>" -> that player; "@me" -> the caller; "@aim" -> who the caller is aiming at;
  //   "@all"/"@alive"/"@dead"/"@bots"/"@humans"/"@!me"/"@ct"/"@t"/"@spec" -> that group (TARGET_FILTERS);
  //   otherwise a case-insensitive name match (exact wins, else all partials). Empty on no match.
  //   "@me"/"@!me"/"@aim" need a player caller (empty from the console).
  //   filterImmunity (default false): drop targets the caller can't act on (admin immunity); used by
  //   the destructive base commands. Degrades to no-filter if @s2script/admin isn't loaded.
  Player.target = function (pattern, callerSlot, filterImmunity) {
    if (typeof pattern !== "string" || pattern.length === 0) return [];
    var hasCaller = typeof callerSlot === "number" && callerSlot >= 0;
    var res;
    var filter = Object.prototype.hasOwnProperty.call(TARGET_FILTERS, pattern) ? TARGET_FILTERS[pattern] : null;
    if (pattern === "@!me") {
      if (!hasCaller) return [];
      res = Player.allConnected().filter(function (p) { return p.slot !== callerSlot; });
    } else if (filter) {
      res = Player.allConnected().filter(filter.pick);
    } else if (pattern === "@me") {
      if (!hasCaller) return [];
      var me = Player._fromSlotUnchecked(callerSlot);
      res = me ? [me] : [];
    } else if (pattern === "@aim") {
      if (!hasCaller) return [];
      res = aimTarget(callerSlot);
    } else if (pattern.charAt(0) === "#") {
      var uid = parseInt(pattern.slice(1), 10);
      if (isNaN(uid)) return [];
      var p = Player.fromUserId(uid);
      res = p ? [p] : [];
    } else {
      var needle = pattern.toLowerCase();
      var conn = Player.allConnected();
      var exact = [], partial = [];
      for (var i = 0; i < conn.length; i++) {
        var nm = conn[i].playerName;
        if (typeof nm !== "string") continue;
        var low = nm.toLowerCase();
        if (low === needle) exact.push(conn[i]);
        else if (low.indexOf(needle) !== -1) partial.push(conn[i]);
      }
      res = exact.length ? exact : partial;
    }
    if (filterImmunity && typeof globalThis.__s2_admin_can_target === "function") {
      var ct = globalThis.__s2_admin_can_target, out = [];
      for (var k = 0; k < res.length; k++) if (ct(callerSlot | 0, res[k].slot)) out.push(res[k]);
      return out;
    }
    return res;
  };

  // pawn.origin / pawn.angles -> compat aliases delegating to the generated sceneNode wrapper.
  // (The hand-written pointer-chain reads are superseded by the navgen SceneNode; these aliases
  //  keep backwards-compat for any code that already uses pawn.origin or pawn.angles.)
  Object.defineProperty(Pawn.prototype, "origin", {
    get: function () { var s = this.sceneNode; return s ? s.absOrigin : null; },
    enumerable: true, configurable: true,
  });
  Object.defineProperty(Pawn.prototype, "angles", {
    get: function () { var s = this.sceneNode; return s ? s.absRotation : null; },
    enumerable: true, configurable: true,
  });

  // pawn.controller -> the typed Player via m_hController (shadows the raw generated `controller`).
  Object.defineProperty(Pawn.prototype, "controller", {
    get: function () {
      var off = __s2_schema_offset("CBasePlayerPawn", "m_hController");
      if (off < 0) return null;
      var h = this.ref.readHandle(off);
      return h ? new Player(h) : null;
    }, enumerable: true, configurable: true,
  });

  // pawn.isValid — SourceMod/CSSharp-sense validity: live per the HOST'S BOOKS (+ slot
  // check) AND fully spawned (out of the engine EF_IN_STAGING_LIST). The staging bit is
  // read from the identity SLOT via ref.identityFlags() — the pre-E1 readInt32Via([16],48)
  // instance chain (the changelevel-UAF crash site) is gone. If the flags read is
  // unavailable (null), fall back to liveness (do not over-block a live pawn).
  Object.defineProperty(Pawn.prototype, "isValid", {
    get: function () {
      if (!this.ref.isValid()) return false;
      var flags = this.ref.identityFlags();
      return flags === null ? true : (flags & 4) === 0;   // EF_IN_STAGING_LIST = 1<<2 (CS2 fact)
    },
    enumerable: true, configurable: true,
  });

  // pawn.slay() — kill this pawn via the self-resolved CBasePlayerPawn::CommitSuicide (the
  // `commitSuicide` descriptor; the receiver is serial-gated, so a stale pawn is a no-op).
  //
  // bForce = TRUE is load-bearing, not a default: the function body is an m_fNextSuicideTime rate
  // limiter with a `test bForce; je ret`, so passing false makes slay() a SILENT no-op for any player
  // who died recently. bExplode = false is the plain (non-gib) kill. Neither is caller-supplied.
  Pawn.prototype.slay = function () {
    if (!callCommitSuicide) return;
    callCommitSuicide(this, /*bExplode=*/false, /*bForce=*/true);
  };

  // pawn.heal(amount, opts) — add `amount` health, capped at m_iMaxHealth (or opts.max for
  // overheal). Never lowers health that is already above the cap, and never revives: a dead or
  // stale pawn returns null. Returns the new health. Damage goes the other way through the core's
  // EntityRef.takeDamage, which runs the game's damage rules; healing has no such rules to run.
  Pawn.prototype.heal = function (amount, opts) {
    if (typeof amount !== "number" || !isFinite(amount) || amount < 0)
      throw new TypeError("s2script: pawn.heal() requires a finite amount >= 0");
    var health = this.health;
    if (health === null || health <= 0) return null;
    var cap = opts && opts.max !== undefined ? opts.max : this.maxHealth;
    if (typeof cap !== "number" || !isFinite(cap)) return null;
    var next = Math.min(Math.floor(cap), health + Math.floor(amount));
    if (next <= health) return health;
    this.health = next;
    return this.health;
  };

  // pawn.maxSpeed — the pawn's CURRENT movement speed cap, via CCSPlayerPawn::GetPlayerMaxSpeed (the
  // `getPlayerMaxSpeed` descriptor; the receiver is serial-gated, so a stale pawn reads null).
  //
  // A getter rather than a field because the engine COMPUTES this — there is no m_flMaxSpeed on
  // CCSPlayerPawn in the schema, so there is nothing to read. `null` (not 0) when the descriptor
  // failed its load-time gate or the ref is stale: 0 is a legitimate speed (a frozen player), so it
  // must not double as "unavailable". engineCallStatus("getPlayerMaxSpeed") names the reason.
  Object.defineProperty(Pawn.prototype, "maxSpeed", {
    get: function () {
      if (!callGetPlayerMaxSpeed) return null;
      var v = callGetPlayerMaxSpeed(this);
      return typeof v === "number" ? v : null;
    }
  });

  // pawn.setVelocity(x,y,z) — best-effort velocity write (serial-gated). Writes m_vecAbsVelocity's
  // 3 floats + one notifyStateChanged; returns false if the field is unresolved or the ref is stale.
  Pawn.prototype.setVelocity = function (x, y, z) {
    var off = __s2_schema_offset("CBaseEntity", "m_vecAbsVelocity");
    if (off < 0) return false;
    var ok = this.ref.writeFloat32(off, +x) && this.ref.writeFloat32(off + 4, +y) && this.ref.writeFloat32(off + 8, +z);
    if (ok) this.ref.notifyStateChanged(off);
    return !!ok;
  };

  // pawn.readKinematics(out, i) — the per-tick movement snapshot, allocation-free: ONE gather native
  // call fills 13 slots of a caller-owned Float64Array (origin xyz, eye angles pitch/yaw/roll, abs
  // velocity xyz, m_fFlags, m_MoveType, duck amount, held buttons low 32 bits). Built for run timers / replay recorders that
  // sample every player every tick, where the generated getters would allocate a Vector per field.
  // The plan is compiled once from live schema offsets; any unresolved offset disables it (false).
  var KINEMATICS_SLOTS = 13;
  var kinematicsPlan = null;   // null = not built, or an offset did not resolve yet
  var kinematicsMisses = 0;    // a failed build retries every 64th call (schema may warm up later)
  function buildKinematicsPlan() {
    var GK = globalThis.__s2pkg_entity && globalThis.__s2pkg_entity.GatherKind;
    var body = __s2_schema_offset("CBaseEntity", "m_CBodyComponent");
    var node = __s2_schema_offset("CBodyComponent", "m_pSceneNode");
    var abs = __s2_schema_offset("CGameSceneNode", "m_vecAbsOrigin");
    var eye = __s2_schema_offset("CCSPlayerPawn", "m_angEyeAngles");
    var vel = __s2_schema_offset("CBaseEntity", "m_vecAbsVelocity");
    var flg = __s2_schema_offset("CBaseEntity", "m_fFlags");
    var mt = __s2_schema_offset("CBaseEntity", "m_MoveType");
    var ms = __s2_schema_offset("CBasePlayerPawn", "m_pMovementServices");
    var duck = __s2_schema_offset("CCSPlayer_MovementServices", "m_flDuckAmount");
    var btn = __s2_schema_offset("CPlayer_MovementServices", "m_nButtons");
    var btnState = __s2_schema_offset("CInButtonState", "m_pButtonStates");
    if (!GK || body < 0 || node < 0 || abs < 0 || eye < 0 || vel < 0 || flg < 0 || mt < 0 || ms < 0 || duck < 0 || btn < 0 || btnState < 0) return null;
    return new Int32Array([
      2, body, node, abs, GK.Float32, 3,
      0, eye, GK.Float32, 3,
      0, vel, GK.Float32, 3,
      0, flg, GK.UInt32, 1,
      0, mt, GK.UInt8, 1,
      1, ms, duck, GK.Float32, 1,
      1, ms, btn + btnState, GK.UInt32, 1,   // m_pButtonStates[0] low word == pawn.buttons
    ]);
  }
  Pawn.KINEMATICS_SLOTS = KINEMATICS_SLOTS;
  Pawn.prototype.readKinematics = function (out, outIndex) {
    if (kinematicsPlan === null) {
      if ((kinematicsMisses++ & 63) !== 0) return false;
      kinematicsPlan = buildKinematicsPlan();
      if (kinematicsPlan === null) return false;
    }
    return this.ref.gather(kinematicsPlan, out, outIndex === undefined ? 0 : outIndex) === KINEMATICS_SLOTS;
  };

  // --- Item / weapon manipulation slice (Task 4): pawn.giveNamedItem/weapons/stripWeapons/
  // dropActiveWeapon/removeWeapon — over the `giveNamedItem`/`removePlayerItem` descriptors declared
  // in games/cs2/gamedata/game.cs2.jsonc (A5b; they were bespoke shim ops before) plus the Task-1
  // __s2_entity_subobj_vcall op and EntityRef.readHandleVector.
  // Offsets are live-resolved via __s2_schema_offset (never baked, self-healing); __s2_schema_offset
  // walks the base-class chain (schema_find_field in the shim), so passing "CCSPlayer_WeaponServices"
  // still resolves m_hMyWeapons even though it's declared on the base CPlayer_WeaponServices.

  // pawn.giveNamedItem(name) — give this pawn a weapon/item by classname (CsItem.AK47 or a raw "weapon_*"
  // string). Returns the created Weapon, or null if the ItemServices ptr is unresolved / failed / stale.
  //
  // The m_pItemServices hop is the descriptor's `receiver.via` now, so it is live-resolved per invoke
  // by the same cached schema resolver this file used to call directly — an unresolved offset degrades
  // THIS invocation to null and names itself in __s2pkg_cs2_calls.status("giveNamedItem"). The four
  // trailing args (iSubType, pScriptItem, a5, a6) are hardcoded 0 exactly as the shim op passed them
  // and are deliberately not exposed. The returned handle comes back through the books-gated adopt
  // path, so a raw engine pointer can never mint an EntityRef.
  Pawn.prototype.giveNamedItem = function (name) {
    if (!callGiveNamedItem || name == null) return null;
    var ref = callGiveNamedItem(this, String(name), 0, 0, 0, 0);
    return ref ? new Weapon(ref) : null;
  };

  // pawn.emitSound(name, opts?) — play a named CS2 SoundEvent from this pawn (its serial-gated
  // EntityRef is the source entity; a stale ref emits nothing -> 0). opts = { recipients?: slots[],
  // volume?: [0,1] } — same as Sound.emit minus entity. Returns the engine sound GUID or 0.
  Pawn.prototype.emitSound = function (name, opts) {
    var pkg = globalThis.__s2pkg_sound;
    if (!pkg || !pkg.Sound) return 0;
    var o = opts || {};
    return pkg.Sound.emit(name, { entity: this.ref, recipients: o.recipients, volume: o.volume });
  };

  // Entity ops forwarded from the pawn's serial-gated EntityRef. Thin by design: the engine ops are
  // entity-generic (see @s2script/sdk/entity) and these exist because a pawn is what a plugin
  // actually holds — `pawn.ref.setGravityScale(x)` stays equivalent.
  //
  // Guarded on the METHOD, not on `this.ref`. A Pawn is always constructed with a ref
  // (`function Pawn(ref) { this.ref = ref; }`), so a ref check would be dead code; what can actually
  // be missing is the method itself on an older core, the same skew emitSound guards for via
  // __s2pkg_sound. Staleness needs no guard here — the EntityRef method is serial-gated and returns
  // false on a dead ref, which is precisely the behaviour to pass through.
  //
  // setBodyGroupByName is deliberately NOT forwarded: a model concern rather than a player one. It
  // stays reachable as pawn.ref.setBodyGroupByName(...).
  function forwardToRef(method) {
    return function () {
      var r = this.ref, f = r && r[method];
      return typeof f === "function" ? f.apply(r, arguments) : false;
    };
  }
  // pawn.stopSound(name) — the counterpart to emitSound. No recipients/volume: the engine stops the
  // sound for everyone hearing it.
  Pawn.prototype.stopSound = forwardToRef("stopSound");
  Pawn.prototype.setGravityScale = forwardToRef("setGravityScale");
  Pawn.prototype.applyAbsVelocityImpulse = forwardToRef("applyAbsVelocityImpulse");
  Pawn.prototype.setModelScale = forwardToRef("setModelScale");

  // pawn.activeWeapon — the currently-deployed weapon (m_hActiveWeapon on WeaponServices), as a Weapon.
  // null if unresolved / none / stale.
  Object.defineProperty(Pawn.prototype, "activeWeapon", {
    get: function () {
      var ws = this.weaponServices;               // nav wrapper (may be null)
      var h = ws ? ws.activeWeapon : null;        // -> EntityRef | null
      return h ? new Weapon(h) : null;
    },
    enumerable: true, configurable: true,
  });

  // pawn.weapons — this pawn's held weapons (m_hMyWeapons, a CUtlVector<CHandle> on the WeaponServices
  // sub-object), each decoded + serial-gated into a live Weapon. [] if offsets/chain unresolved / stale.
  Object.defineProperty(Pawn.prototype, "weapons", {
    get: function () {
      var wsOff = __s2_schema_offset("CBasePlayerPawn", "m_pWeaponServices");
      var vecOff = __s2_schema_offset("CCSPlayer_WeaponServices", "m_hMyWeapons");
      if (wsOff < 0 || vecOff < 0) return [];
      var refs = this.ref.readHandleVector([wsOff], vecOff, 64);
      var out = [];
      for (var i = 0; i < refs.length; i++) out.push(new Weapon(refs[i]));
      return out;
    },
    enumerable: true, configurable: true,
  });

  // pawn.removeWeapon(weapon) — remove ONE Weapon through its owner's WeaponServices, including
  // inventory/deploy transitions and scheduled destruction. false if unavailable/stale.
  Pawn.prototype.removeWeapon = function (weapon) {
    return weapon ? weapon.remove() : false;
  };

  // pawn.stripWeapons() / pawn.disarm() — remove ALL held weapons by folding over Weapon.remove(). `ws` is
  // a snapshot (each Weapon is independent + serial-gated), so mutating m_hMyWeapons mid-loop is safe.
  // Returns true iff every weapon removed.
  Pawn.prototype.stripWeapons = function () {
    var ws = this.weapons;
    var ok = true;
    for (var i = 0; i < ws.length; i++) { if (!ws[i].remove()) ok = false; }
    return ok;
  };
  Pawn.prototype.disarm = function () { return this.stripWeapons(); };   // destroy-all alias

  // pawn.dropWeapon(weapon) — drop ONE held weapon as a world pickup (SourceMod's CS_DropWeapon),
  // over the `dropWeapon` descriptor. Unlike removeWeapon, the weapon entity survives. The weapon
  // must be held by THIS pawn: the engine is not asked to drop someone else's weapon. false if the
  // descriptor is degraded, either ref is stale, or the weapon is not this pawn's.
  Pawn.prototype.dropWeapon = function (weapon) {
    if (!callDropWeapon || !weapon || !this.ref.isValid() || !weapon.ref.isValid()) return false;
    var owner = weapon.owner;
    if (!owner || owner.ref.index !== this.ref.index || owner.ref.id !== this.ref.id) return false;
    // Owner resolution can run plugin code; recheck both refs last (a stale entity argument
    // marshals to nullptr, which the engine treats as a no-op, but say false rather than pretend).
    if (!this.ref.isValid() || !weapon.ref.isValid()) return false;
    return callDropWeapon(this, weapon.ref, 0, 0) === undefined;
  };

  // pawn.dropActiveWeapon() — drop the deployed weapon as a world pickup. false when there is no
  // active weapon or dropWeapon would return false.
  Pawn.prototype.dropActiveWeapon = function () {
    var w = this.activeWeapon;
    return w ? this.dropWeapon(w) : false;
  };

  // --- Player fire control: the effective "can't fire" gate is m_flNextAttack (a GameTime_t, seconds) on
  // the CCSPlayer_WeaponServices SUB-OBJECT, reached via the m_pWeaponServices pointer. Written through the
  // write-chain primitive (writeFloat32Via). The fire check is server-authoritative, so the raw write blocks
  // the shot — no notifyStateChanged needed. It's a time gate the engine advances past: a durable block is a
  // large `seconds` or a per-OnGameFrame refresh (the caller's policy).
  function fireGateOffsets() {
    var wsOff = __s2_schema_offset("CBasePlayerPawn", "m_pWeaponServices");
    var naOff = __s2_schema_offset("CCSPlayer_WeaponServices", "m_flNextAttack");
    return (wsOff < 0 || naOff < 0) ? null : { ws: wsOff, na: naOff };
  }
  function nowGameTime() {
    var Server = __s2require("@s2script/sdk/server").Server;
    var t = Server ? Server.gameTime : 0;
    return (typeof t === "number") ? t : 0;
  }

  // pawn.nextAttack — the current m_flNextAttack (seconds), or null if unresolved/stale. Read companion to
  // blockFiring (verifies the write landed).
  Object.defineProperty(Pawn.prototype, "nextAttack", {
    get: function () {
      var o = fireGateOffsets();
      return o ? this.ref.readFloat32Via([o.ws], o.na) : null;
    },
    enumerable: true, configurable: true,
  });

  // pawn.blockFiring(seconds?) — block ALL weapon fire for `seconds` (default ~effectively-indefinite).
  // Writes m_flNextAttack = gameTime + seconds. Returns false if unresolved/stale.
  Pawn.prototype.blockFiring = function (seconds) {
    var o = fireGateOffsets();
    if (!o) return false;
    var dur = (typeof seconds === "number" && isFinite(seconds)) ? seconds : 1e9;
    return this.ref.writeFloat32Via([o.ws], o.na, nowGameTime() + dur);
  };

  // pawn.allowFiring() — clear the block (m_flNextAttack = now). Returns false if unresolved/stale.
  Pawn.prototype.allowFiring = function () {
    var o = fireGateOffsets();
    if (!o) return false;
    return this.ref.writeFloat32Via([o.ws], o.na, nowGameTime());
  };

  // pawn.moveType — the pawn's MoveType_t (a uint8 enum → not codegen'd, so hand-written). GET reads
  // m_MoveType (null on a stale ref). SET writes BOTH m_MoveType AND m_nActualMoveType (CS2 uses the
  // Type/ActualType pair — one alone may not take) + notifyStateChanged. @s2script/funcommands uses this
  // for noclip (NOCLIP=7 <-> WALK=2) and freeze (NONE=0). MoveType_t (const.h): NONE=0, WALK=2, NOCLIP=7.
  Object.defineProperty(Pawn.prototype, "moveType", {
    get: function () {
      var o = __s2_schema_offset("CBaseEntity", "m_MoveType");
      return o < 0 ? null : this.ref.readUInt8(o);
    },
    set: function (v) {
      var o1 = __s2_schema_offset("CBaseEntity", "m_MoveType");
      var o2 = __s2_schema_offset("CBaseEntity", "m_nActualMoveType");
      if (o1 < 0) return;
      var ok = this.ref.writeUInt8(o1, v | 0);
      if (o2 >= 0) this.ref.writeUInt8(o2, v | 0);
      if (ok) this.ref.notifyStateChanged(o1);
    }
  });

  // pawn.buttons — the live "buttons held" mask (low 32 bits as a Number, so bitwise edge-detection
  // works), via the same movement-services pointer chain the center-menu poller below uses (readButtons)
  // — kept identical (CBasePlayerPawn -> m_pMovementServices -> CPlayer_MovementServices.m_nButtons ->
  // CInButtonState.m_pButtonStates[0]) so the two never drift. IN_USE = 32 (in_buttons.h). 0 if the
  // chain/ref is unreadable (stale ref, or before the schema is warm).
  Object.defineProperty(Pawn.prototype, "buttons", {
    get: function () {
      var msPtrOff = __s2_schema_offset("CBasePlayerPawn", "m_pMovementServices");
      var btnOff = __s2_schema_offset("CPlayer_MovementServices", "m_nButtons");
      var btnStateOff = __s2_schema_offset("CInButtonState", "m_pButtonStates");
      if (msPtrOff < 0 || btnOff < 0 || btnStateOff < 0) return 0;
      var v = this.ref.readUInt64Via([msPtrOff], btnOff + btnStateOff);   // index 0 of m_pButtonStates[3]
      return v === null ? 0 : Number(v & 0xFFFFFFFFn);
    },
    configurable: true
  });

  // pawn.eyePosition — where the camera sits: the body world origin + m_vecViewOffset (SourceMod's
  // GetClientEyePosition; Deadworks and Swiftly compute it the same way). m_vecViewOffset is a
  // CNetworkViewOffsetVector of three CNetworkedQuantizedFloat members whose float value is their
  // first 4 bytes. That type is opaque to the schema, so its 8-byte stride is checked from the
  // reflected member offsets (m_vecY - m_vecX == m_vecZ - m_vecY == 8) and a mismatch reads null
  // rather than a guessed layout. It tracks crouching (~64u standing, ~46u ducked).
  var viewOffsetLayout = null;   // [viewOffset, x, y, z] once resolved; false when the layout check fails
  function eyeOffsets() {
    if (viewOffsetLayout !== null) return viewOffsetLayout;
    var vo = __s2_schema_offset("CBaseModelEntity", "m_vecViewOffset");
    var x = __s2_schema_offset("CNetworkViewOffsetVector", "m_vecX");
    var y = __s2_schema_offset("CNetworkViewOffsetVector", "m_vecY");
    var z = __s2_schema_offset("CNetworkViewOffsetVector", "m_vecZ");
    if (vo < 0 || x < 0 || y < 0 || z < 0) return false;            // not cached: retried next read
    viewOffsetLayout = (y - x === 8 && z - y === 8) ? [vo, x, y, z] : false;
    return viewOffsetLayout;
  }
  Object.defineProperty(Pawn.prototype, "eyePosition", {
    get: function () {
      var l = eyeOffsets();
      var s = this.sceneNode; var o = s ? s.absOrigin : null;
      if (!l || !o) return null;
      var dx = this.ref.readFloat32(l[0] + l[1]);
      var dy = this.ref.readFloat32(l[0] + l[2]);
      var dz = this.ref.readFloat32(l[0] + l[3]);
      if (dx === null || dy === null || dz === null) return null;
      var Vector = __s2require("@s2script/sdk/math").Vector;
      return new Vector(o.x + dx, o.y + dy, o.z + dz);
    },
    configurable: true
  });

  // pawn.aimTrace(opts?) — trace from the pawn's eyes along its view angles: "what is this player
  // looking at". The engine-generic ray-trace (CNavPhysicsInterface::TraceShape) lives in
  // @s2script/trace; this composes the CS2 eye position + eyeAngles. The eye is `eyePosition`; on a
  // build whose view-offset layout check fails it falls back to the origin + a standing 64u.
  // Ignores the pawn's own entity by default (don't self-hit). Returns a TraceHit, or null if the
  // body transform / eye angles are unreadable (stale ref). CS2 field names stay in this game layer.
  Pawn.prototype.aimTrace = function (opts) {
    var a = this.eyeAngles;
    var eye = this.eyePosition;
    if (!eye) {
      var s = this.sceneNode; var o = s ? s.absOrigin : null;
      eye = o ? { x: o.x, y: o.y, z: o.z + 64 } : null;   // Trace.ray reads .x/.y/.z
    }
    if (!eye || !a) return null;
    return globalThis.__s2pkg_trace.Trace.ray(eye, a, (opts && opts.distance) || 8192, {
      mask: opts && opts.mask,
      ignoreEntity: (opts && opts.ignoreEntity !== undefined) ? opts.ignoreEntity : this.ref
    });
  };

  // slot -> controller entity (index slot+1) -> m_hPlayerPawn handle -> pawn EntityRef.
  Pawn.forSlot = function (slot) {
    var PAWN_HANDLE = __s2_schema_offset("CCSPlayerController", "m_hPlayerPawn");
    if (PAWN_HANDLE < 0) return null;
    var ctrlIndex = slot + 1;
    var ctrl = new EntityRef(ctrlIndex, __s2_ent_id_for_index(ctrlIndex));
    if (!ctrl.isValid()) return null;
    var handle = ctrl.readInt32(PAWN_HANDLE);
    if (handle === null) return null;
    var d = __s2_handle_adopt(handle >>> 0);
    if (!d) return null;                       // dangling m_hPlayerPawn can never mint a live ref
    var pawn = new EntityRef(d[0], d[1]);
    return pawn.isValid() ? new Pawn(pawn) : null;
  };

  // CS2 chat color control bytes (values from CounterStrikeSharp's ChatColors enum). The PLUGIN composes
  // colored messages with these (SourceMod-parity — color is content, not a native-layer default); just
  // put one at the front of the message (`Green + "hi"`). No leading space needed — @s2script/chat prefixes
  // every line with an invisible zero-width space so the first color byte is never swallowed. Frozen so
  // consumers can't mutate.
  var ChatColors = Object.freeze({
    Default: "\x01", White: "\x01", DarkRed: "\x02", LightPurple: "\x03", Green: "\x04", Olive: "\x05",
    Lime: "\x06", Red: "\x07", Grey: "\x08", Yellow: "\x09", Silver: "\x0A", Blue: "\x0B", DarkBlue: "\x0C",
    BlueGrey: "\x0D", Purple: "\x0E", LightRed: "\x0F", Orange: "\x10"
  });

  // CS2's m_iHideHUD bits, for @s2script/sdk/hud's Hud.hide/show. The mask itself is engine-generic
  // and multiplexed in core; only what each bit hides is a CS2 fact. Other bits pass through as numbers.
  // Bit 6 hides the weapons HUD (ammo, weapon name, slot list), not chat: it was first published as
  // `Chat`, which stays as a deprecated alias so existing plugins keep loading.
  var HideHud = Object.freeze({
    Radar: 1 << 1, Health: 1 << 2, Crosshair: 1 << 3, Money: 1 << 4, RoundTimer: 1 << 5, Weapons: 1 << 6,
    Chat: 1 << 6
  });

  // Hand the tag table to core's expander (core/js/colors.js). This is the ONLY direction game
  // colour knowledge may travel: core receives a map, it never holds one. setTable lowercases the
  // keys, so `Green` above is reachable as `{green}` in any phrase file an operator edits.
  // Guarded for an older core that predates the expander.
  if (globalThis.__s2_colors && typeof globalThis.__s2_colors.setTable === "function") {
    globalThis.__s2_colors.setTable(ChatColors);
  }

  // --- Activity: SourceMod's admin-activity layer moved to the engine-generic SDK
  // (`@s2script/sdk` Activity, core/js/prelude.js). Re-exported here so existing
  // `import { Activity } from "@s2script/cs2"` keeps working; it forwards to the same object.
  // Resolved at call time, not init: offline harnesses run this bundle without the core prelude.
  var Activity = new Proxy({}, {
    get: function (_t, k) { var a = globalThis.__s2pkg_commands && globalThis.__s2pkg_commands.Activity; return a ? a[k] : undefined; },
    set: function (_t, k, v) { var a = globalThis.__s2pkg_commands && globalThis.__s2pkg_commands.Activity; if (a) a[k] = v; return true; },
  });

  // --- CS2 Menu renderer ---
  // The WASD / show_survival_respawn_status center HTML renderer used to live here. CS2 now paints
  // both MenuStyle.Center and MenuStyle.Chat through the hudkit sheet in menuhud.js (concatenated
  // after components.js). Freeze/cursor/Tab live with that renderer. pickPlayer stays a Menu.

  // --- CS2 vote rail ---
  // The live HTML tally (show_survival_respawn_status) used to live here. CS2 now paints votes as
  // a right-side rail on s2script_lib.xml (addon 3790153369). voterail.js is concatenated after
  // menuhud.js and uses hudkit.layout.

  // pickPlayer(adminSlot, onPicked): a target-picker Center menu over connected players (the adminmenu
  // framework's shared player-picker). The item info is the userid (stable across the pick), re-resolved
  // via Player.fromUserId on select so a player who left in the meantime -> a graceful skip (never a stale
  // handle/pointer crossing the menu selection).
  function pickPlayer(adminSlot, onPicked) {
    var Menu = globalThis.__s2pkg_menu.Menu, MenuStyle = globalThis.__s2pkg_menu.MenuStyle;
    var m = new Menu("Select a player");
    m.style = MenuStyle.Center;
    m.freezePlayer = true;
    var players = Player.allConnected();
    for (var i = 0; i < players.length; i++) {
      var p = players[i];
      m.addItem(String(p.userId), (p.playerName || ("slot " + p.slot)));
    }
    m.onSelect(function (e) {
      var target = Player.fromUserId(parseInt(e.info, 10));
      if (!target) { globalThis.__s2pkg_chat.Chat.toSlot(adminSlot, "Player no longer available"); return; }
      onPicked(target);
    });
    m.display(adminSlot, 30);
  }

  // --- Beam: a CEnvBeam point-to-point line. CS2 schema names live HERE (never in core). Composes the
  //     engine-generic createEntity/spawn/teleport/remove primitive (@s2script/entity) + raw schema
  //     writes on the created ref. Offsets are re-resolved per call (never cached at module scope) —
  //     the same self-healing convention as the rest of this file.
  var RENDERMODE_TRANSALPHA = 4;   // RenderMode_t::kRenderTransAlpha (verify at the live gate)
  function beamPackRGBA(c) {
    return ((c[0] & 255) | ((c[1] & 255) << 8) | ((c[2] & 255) << 16) | ((c[3] & 255) << 24)) >>> 0;
  }
  function beamWriteEnd(ref, end) {
    var o = __s2_schema_offset("CBeam", "m_vecEndPos");
    if (o < 0) return false;
    var ok = ref.writeFloat32(o, end.x) && ref.writeFloat32(o + 4, end.y) && ref.writeFloat32(o + 8, end.z);
    if (ok) ref.notifyStateChanged(o);
    return !!ok;
  }
  var Beam = {
    // Draw a point-to-point beam (env_beam) from start to end. Returns a handle, or null if the entity
    // couldn't be created. The beam is game-world-owned (NOT auto-removed on plugin unload) — the caller
    // owns cleanup via handle.remove().
    draw: function (start, end, opts) {
      opts = opts || {};
      var ref = globalThis.__s2pkg_entity.createEntity("env_beam");
      if (!ref) return null;
      var rmOff = __s2_schema_offset("CBaseModelEntity", "m_nRenderMode");
      if (rmOff >= 0) ref.writeUInt8(rmOff, RENDERMODE_TRANSALPHA);
      var widthOff = __s2_schema_offset("CBeam", "m_fWidth");
      if (widthOff >= 0) ref.writeFloat32(widthOff, opts.width || 2.0);
      var colorOff = __s2_schema_offset("CBaseModelEntity", "m_clrRender");
      if (colorOff >= 0) ref.writeUInt32(colorOff, beamPackRGBA(opts.color || [255, 0, 0, 255]));
      beamWriteEnd(ref, end);
      ref.teleport([start.x, start.y, start.z]);   // start = the entity's own origin
      ref.spawn();
      return {
        ref: ref,
        update: function (s, e) { ref.teleport([s.x, s.y, s.z]); beamWriteEnd(ref, e); },
        remove: function () { return ref.remove(); }
      };
    }
  };

  // --- Particles: an info_particle_system (CParticleSystem) placed in the world. The recipient filter
  //     the engine's DispatchParticleEffect takes is the entity's transmit set here: visibleTo hands
  //     the slots to @s2script/transmit, which hides the entity from everyone else every snapshot.
  //     The effect must be precached (built-in effects are; a custom .vpcf goes in onPrecache).
  //     Game-world-owned; a `lifetime` removal is a timer of the calling plugin.
  function particleSlots(list) {
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var v = list[i];
      var slot = (typeof v === "number") ? v : (v && typeof v.slot === "number" ? v.slot : -1);
      if (slot >= 0 && slot < 64 && out.indexOf(slot) < 0) out.push(slot);
    }
    return out;
  }
  function particleVec(v, name) {
    if (v && typeof v.x === "number") return [v.x, v.y, v.z];
    if (Array.isArray(v) && v.length === 3) return [+v[0], +v[1], +v[2]];
    throw new TypeError("Particles.create: " + name + " must be a Vector, {x,y,z} or [x,y,z]");
  }
  var Particles = {
    create: function (effect, origin, opts) {
      opts = opts || {};
      if (typeof effect !== "string" || !effect) throw new TypeError("Particles.create: effect must be a non-empty string");
      var o = particleVec(origin, "origin");
      var a = opts.angles !== undefined ? particleVec(opts.angles, "angles") : null;
      var kv = { effect_name: effect, start_active: opts.start === false ? 0 : 1 };
      var extra = opts.keyvalues || {};
      for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) kv[k] = extra[k];
      var ent = globalThis.__s2pkg_entity;
      // Create, place, then spawn: a keyvalue spawn would start the effect at the world origin
      // before a later teleport could move it. EKV has no vector setter, so teleport places it.
      var ref = ent.createEntity("info_particle_system");
      if (!ref) return null;
      ref.teleport(o, a);
      if (!ref.spawn(kv)) { ref.remove(); return null; }
      if (opts.visibleTo !== undefined) globalThis.__s2pkg_transmit.Transmit.setVisibleTo(ref, particleSlots(opts.visibleTo));
      if (opts.parent) ref.acceptInput("SetParent", "!activator", opts.parent);
      if (typeof opts.lifetime === "number" && opts.lifetime > 0) {
        globalThis.__s2pkg_timers.delay(opts.lifetime * 1000).then(function () { ref.remove(); });
      }
      return {
        ref: ref,
        start: function () { return ref.acceptInput("Start"); },
        stop: function () { return ref.acceptInput("Stop"); },
        setVisibleTo: function (list) { return globalThis.__s2pkg_transmit.Transmit.setVisibleTo(ref, particleSlots(list)); },
        remove: function () { return ref.remove(); }
      };
    }
  };

  // TriggerZone — a runtime trigger_multiple with a programmatic AABB (zones real-trigger backend).
  // create -> configure collision schema -> spawn -> teleport -> Enable/activateCollision -> setModel ->
  // Enable/activateCollision (the arbitrary-box recipe: the post-spawn setModel builds the physics
  // aggregate and activateCollision(=SetCollisionBounds+SetSolid(BBOX)) reshapes it to the box, so the
  // trigger fires OnStartTouch/OnEndTouch). Detection is the caller's (`onOutput` on those outputs).
  // Non-solid (players pass through). Game-world-owned; the caller owns remove().
  function collOffset(field) {
    var base = __s2_schema_offset("CBaseModelEntity", "m_Collision");   // embedded CCollisionProperty
    var rel  = __s2_schema_offset("CCollisionProperty", field);
    return (base >= 0 && rel >= 0) ? (base + rel) : -1;
  }
  function writeVecAt(ref, off, x, y, z) {
    if (off < 0) return false;
    var ok = ref.writeFloat32(off, +x) && ref.writeFloat32(off + 4, +y) && ref.writeFloat32(off + 8, +z);
    if (ok) ref.notifyStateChanged(off);
    return !!ok;
  }
  var TriggerZone = {
    // min/max = world-space corners ({x,y,z}). opts (optional): { model?, spawnflags? }.
    // The model is REQUIRED for the recipe to fire touch — any string works (SetModel builds an
    // error-model aggregate that SetSolid reshapes to the box); defaults to "models/error.vmdl".
    create: function (min, max, opts) {
      opts = opts || {};
      var ent = globalThis.__s2pkg_entity;
      var cx = (min.x + max.x) / 2, cy = (min.y + max.y) / 2, cz = (min.z + max.z) / 2;
      var hx = Math.abs(max.x - min.x) / 2, hy = Math.abs(max.y - min.y) / 2, hz = Math.abs(max.z - min.z) / 2;
      var sf = opts.spawnflags != null ? opts.spawnflags : 1;   // spawnflags (default 1 = clients)
      var SOLID_VPHYSICS = 6, COLLISION_GROUP_WEAPON = 14;      // players pass through weapons
      var model = opts.model || "models/error.vmdl";
      var ref = ent.createEntity("trigger_multiple");
      if (!ref) return null;
      // Clear EF_IN_STAGING_LIST(0x4) before DispatchSpawn: a staged entity spawns without proper touch
      // integration, so touch never fires. CEntityIdentity::m_flags via m_pEntity(@0x10) -> m_flags(@48).
      var preSpawnFlags = ref.readInt32Via([16], 48);
      if (preSpawnFlags !== null) ref.writeInt32Via([16], 48, preSpawnFlags & ~4);
      var sfOff = __s2_schema_offset("CBaseEntity", "m_spawnflags"); if (sfOff >= 0) { ref.writeUInt32(sfOff, sf >>> 0); ref.notifyStateChanged(sfOff); }
      var stOff = collOffset("m_nSolidType");    if (stOff >= 0) { ref.writeUInt8(stOff, SOLID_VPHYSICS); ref.notifyStateChanged(stOff); }
      var fsOff = collOffset("m_usSolidFlags");   if (fsOff >= 0) { ref.writeUInt8(fsOff, 0); ref.notifyStateChanged(fsOff); }
      var cgOff = collOffset("m_CollisionGroup"); if (cgOff >= 0) { ref.writeUInt8(cgOff, COLLISION_GROUP_WEAPON); ref.notifyStateChanged(cgOff); }
      // m_vecMins/Maxs are OBB bounds RELATIVE TO ORIGIN — with the origin teleported to the box CENTER,
      // the bounds must be LOCAL ±half (giving world bounds center±half).
      writeVecAt(ref, collOffset("m_vecMins"), -hx, -hy, -hz);
      writeVecAt(ref, collOffset("m_vecMaxs"),  hx,  hy,  hz);
      var dOff = __s2_schema_offset("CBaseTrigger", "m_bDisabled"); if (dOff >= 0) { ref.writeBool(dOff, false); ref.notifyStateChanged(dOff); }
      ref.spawn();                     // DispatchSpawn
      ref.teleport([cx, cy, cz]);      // then teleport to the box center
      ref.acceptInput("Enable");       // arm the trigger
      ref.activateCollision();         // register in the spatial partition
      // The post-spawn SetModel builds the physics aggregate (partition registration alone never fires
      // touch); re-Enable + re-activate after, exactly like the proven path. Do NOT write solid/bounds
      // after SetModel — any such write destroys the model aggregate and touch stops firing.
      ref.setModel(model);
      ref.acceptInput("Enable");
      ref.activateCollision();
      return { ref: ref, center: { x: cx, y: cy, z: cz }, remove: function () { return ref.remove(); } };
    }
  };

  // GameRules — read CCSGameRules via the cs_gamerules proxy's m_pGameRules pointer.
  // Serial-gated at the proxy root (readVia); offsets live-resolved per access (self-healing across map
  // changes — the proxy dies and re-resolves). All getters read null if the proxy is gone.
  function GameRulesView(proxyRef) { this.ref = proxyRef; }
  function grPath() { var o = __s2_schema_offset("CCSGameRulesProxy", "m_pGameRules"); return o < 0 ? null : [o]; }
  function grBool(field)  { return { get: function () { var p = grPath(); if (!p) return null; var o = __s2_schema_offset("CCSGameRules", field); return o < 0 ? null : this.ref.readBoolVia(p, o); } }; }
  function grInt(field)   { return { get: function () { var p = grPath(); if (!p) return null; var o = __s2_schema_offset("CCSGameRules", field); return o < 0 ? null : this.ref.readInt32Via(p, o); } }; }
  function grFloat(field) { return { get: function () { var p = grPath(); if (!p) return null; var o = __s2_schema_offset("CCSGameRules", field); return o < 0 ? null : this.ref.readFloat32Via(p, o); } }; }
  Object.defineProperties(GameRulesView.prototype, {
    warmupPeriod:          grBool("m_bWarmupPeriod"),
    freezePeriod:          grBool("m_bFreezePeriod"),
    roundTime:             grInt("m_iRoundTime"),
    freezeTime:            grInt("m_iFreezeTime"),
    totalRoundsPlayed:     grInt("m_totalRoundsPlayed"),
    gamePhase:             grInt("m_gamePhase"),
    bombPlanted:           grBool("m_bBombPlanted"),
    roundsPlayedThisPhase: grInt("m_nRoundsPlayedThisPhase"),
    gameRestart:           grBool("m_bGameRestart"),
    gameStartTime:         grFloat("m_flGameStartTime"),
    matchWaitingForResume: grBool("m_bMatchWaitingForResume"),
    hasMatchStarted:       grBool("m_bHasMatchStarted"),
    // Round-control slice: m_fRoundStartTime (GameTime_t read as f32 — validated live: ~= gameTime at
    // round_start). timeElapsed/timeRemaining track ENGINE TRUTH: the engine ends the round at
    // roundStartTime + m_iRoundTime (freeze is the first freezeTime seconds of that span, NOT a
    // separate subtraction). An earlier draft mirrored TTT's GetTimeElapsed (which subtracts
    // freezeTime) — live-gate-caught: that made the HUD/round-end fire freezeTime (~15s) early, so
    // setTimeRemaining(30) ended the round in 15s. freezeTime is exposed as its own read, not folded in.
    roundStartTime:        grFloat("m_fRoundStartTime"),
    timeElapsed: { get: function () {
      var st = this.roundStartTime;
      var srv = globalThis.__s2pkg_server;
      var now = srv && srv.Server ? srv.Server.gameTime : null;
      if (st === null || now === null || now === 0) return null;
      return now - st;
    } },
    timeRemaining: { get: function () {
      var rt = this.roundTime, el = this.timeElapsed;
      if (rt === null || el === null) return null;
      return rt - el;
    } }
  });

  // Write m_iRoundTime through the proxy's m_pGameRules chain, then dirty the PROXY at the
  // m_pGameRules offset (a FLAT offset on the proxy root — the TTT/CSSharp
  // SetStateChanged(proxy, "CCSGameRulesProxy", "m_pGameRules") pattern) so the change renetworks.
  // writeInt32Via deliberately does NOT auto-notify; forgetting the notify means the HUD clock never
  // repaints on clients (the live-gate criterion).
  GameRulesView.prototype.setRoundTime = function (seconds) {
    var p = grPath(); if (!p) return false;
    var o = __s2_schema_offset("CCSGameRules", "m_iRoundTime"); if (o < 0) return false;
    if (!this.ref.writeInt32Via(p, o, seconds | 0)) return false;
    this.ref.notifyStateChanged(p[0]);
    return true;
  };
  // TTT SetTimeRemaining: roundTime = elapsed + seconds.
  GameRulesView.prototype.setTimeRemaining = function (seconds) {
    var el = this.timeElapsed; if (el === null) return false;
    return this.setRoundTime(Math.ceil(el + seconds));
  };
  // TTT AddTimeRemaining: roundTime += delta.
  GameRulesView.prototype.addTimeRemaining = function (seconds) {
    var rt = this.roundTime; if (rt === null) return false;
    return this.setRoundTime(rt + Math.ceil(seconds));
  };
  // Force the round to end (CCSGameRules::TerminateRound). Synchronous: round_end reaches other
  // plugins before this returns. onTerminateRound is still bypassed (SourceMod blockhook).
  GameRulesView.prototype.terminateRound = function (reason, delay) {
    var r = reason | 0;
    if (r < 0 || r > 22) { warn("terminate_round: reason " + r + " out of range 0..22 — rejected"); return false; }
    if (!callTerminateRound) return false;
    if (!grPath()) return false;
    if (!this.ref.isValid()) return false;
    var d = (delay === undefined || delay === null) ? 5.0 : +delay;
    callTerminateRound(this, d, r, 0, 0);
    return true;
  };
  // End the match into the scoreboard and map vote (CGameRules::GoToIntermission). The engine
  // changes level on its own after mp_match_restart_delay.
  GameRulesView.prototype.goToIntermission = function (abortedMatch) {
    if (!callGoToIntermission) return false;
    if (!grPath()) return false;
    if (!this.ref.isValid()) return false;
    callGoToIntermission(this, !!abortedMatch);
    return true;
  };
  // GameRules.onRoundRestart / onRoundRestartPost — the start of every round on the trusted
  // `roundRestart` engine function, delivered by the cs2.round-restart.v1 package adapter
  // (js/adapters/round-restart.js). Load-window only, ledgered like `items`.
  function roundRestartSubscriber(phase, api) {
    return function (handler) {
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: " + api + " outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: " + api + " requires a handler function");
      var gate = (globalThis.__s2pkg_cs2_adapters || {}).roundRestart;
      if (!gate) {
        console.log("[s2script] WARN: " + api + ": the round-restart adapter is not packaged, so this handler will not fire");
        return;
      }
      gate.subscribe(phase, handler);
    };
  }
  var GameRules = (function () {
    // Cache the resolved cs_gamerules proxy (ModSharp/Swiftly cache the gamerules pointer likewise).
    // Serial-gated: on a map change the proxy dies -> isValid() false -> re-scan. Turns get() from an
    // O(N) findByClass scan (~19us) into a single serial check on the hot path (~0.4us).
    var cachedRef = null, cachedView = null;
    return {
      get: function () {
        if (cachedRef && cachedRef.isValid()) return cachedView;
        var ent = globalThis.__s2pkg_entity;
        var refs = ent && ent.Entity ? ent.Entity.findByClass("cs_gamerules") : null;
        if (!refs || refs.length === 0) { cachedRef = null; cachedView = null; return null; }
        cachedRef = refs[0];
        cachedView = new GameRulesView(cachedRef);
        return cachedView;
      }
      ,
      terminateRound: function (reason, delay) {
        var v = this.get();
        return v ? v.terminateRound(reason, delay) : false;
      },
      goToIntermission: function (abortedMatch) {
        var v = this.get();
        return v ? v.goToIntermission(abortedMatch) : false;
      },
      onRoundRestart: roundRestartSubscriber("pre", "GameRules.onRoundRestart()"),
      onRoundRestartPost: roundRestartSubscriber("post", "GameRules.onRoundRestartPost()")
    };
  })();

  // Team scoreboard scores — cs_team_manager entities (≈4: Unassigned/Spectator/T/CT) matched by
  // m_iTeamNum (NEVER by enumeration order), CTeam.m_iScore written flat + notifyStateChanged at the
  // SAME offset (the TTT SetStateChanged(entry, "CTeam", "m_iScore") pattern). Entities are re-found
  // per call (cold path) — deliberately NO cache: team entities die on map change, and TTT's own
  // `_teamManager ??=` cache is a bug we do not replicate.
  var Teams = {
    _find: function (team) {
      var ent = globalThis.__s2pkg_entity;
      if (!ent || !ent.Entity) return null;
      var tno = __s2_schema_offset("CBaseEntity", "m_iTeamNum"); if (tno < 0) return null;
      var refs = ent.Entity.findByClass("cs_team_manager") || [];
      for (var i = 0; i < refs.length; i++) {
        if (refs[i].readUInt8(tno) === (team | 0)) return refs[i];
      }
      return null;
    },
    getScore: function (team) {
      var ref = Teams._find(team); if (!ref) return null;
      var o = __s2_schema_offset("CTeam", "m_iScore"); if (o < 0) return null;
      return ref.readInt32(o);
    },
    setScore: function (team, score) {
      var ref = Teams._find(team); if (!ref) return false;
      var o = __s2_schema_offset("CTeam", "m_iScore"); if (o < 0) return false;
      if (!ref.writeInt32(o, score | 0)) return false;
      ref.notifyStateChanged(o);
      return true;
    },
    addScore: function (team, delta) {
      var cur = Teams.getScore(team); if (cur === null) return false;
      return Teams.setScore(team, cur + (delta | 0));
    },
    // Teams.onJoinTeam(handler) — a player's team request, on the trusted `joinTeam` engine
    // function, delivered by the cs2.join-team.v1 package adapter (js/adapters/join-team.js).
    // Load-window only, ledgered like `items`.
    onJoinTeam: function (handler) {
      var api = "Teams.onJoinTeam()";
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: " + api + " outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: " + api + " requires a handler function");
      var gate = (globalThis.__s2pkg_cs2_adapters || {}).joinTeam;
      if (!gate) {
        console.log("[s2script] WARN: " + api + ": the join-team adapter is not packaged, so this handler will not fire");
        return;
      }
      gate.subscribe(handler, function (ref) { return ref ? new Player(ref) : null; });
    }
  };

  // Map groups — the gamemodes map groups ("mg_active", "workshop", …) a server's `mapgroup`
  // command selects. One IGameTypes call; the engine owns the list, so it is copied out each time.
  var MapGroups = {
    maps: function (name) {
      if (!callGetMapGroupMapList || typeof name !== "string" || !name) return null;
      var list = callGetMapGroupMapList(name);
      return Array.isArray(list) ? list : null;
    }
  };

  // CS2 round-end reasons ("layout is data, semantics are code" — a name<->number mapping is reviewed
  // code). Values HINTed by the CSSharp enum and BINARY-VALIDATED against our build: the engine's
  // `cmp $0x16` bound (max 22 = SurvivalDraw) + every #SFUI_Notice_* switch string present. Gaps
  // 2/3/15 are removed legacy VIP reasons. Closed-loop re-validated at the live gate (terminateRound
  // reason vs the engine-emitted round_end.reason).
  var RoundEndReason = {
    Unknown: 0, TargetBombed: 1, TerroristsEscaped: 4, CTsPreventEscape: 5,
    EscapingTerroristsNeutralized: 6, BombDefused: 7, CTsWin: 8, TerroristsWin: 9,
    RoundDraw: 10, AllHostagesRescued: 11, TargetSaved: 12, HostagesNotRescued: 13,
    TerroristsNotEscaped: 14, GameCommencing: 16, TerroristsSurrender: 17, CTsSurrender: 18,
    TerroristsPlanted: 19, CTsReachedHostage: 20, SurvivalWin: 21, SurvivalDraw: 22
  };
  // cs_win_panel_round final_event values (HINT: TTT/CSSharp usage; validated at the live gate
  // against a natural round end's engine-emitted value).
  var WinPanelFinalEvent = { CTsWin: 2, TerroristsWin: 3 };

  // CS2 user-message sugar over the generic @s2script/usermessages builder.
  // The engine's fade-flag vocabulary, complete. An object rather than five loose consts so the
  // unused members are documentation instead of dead bindings a linter has to be told to ignore —
  // `opts.flags` is a raw number, and this is where a caller finds out what to pass.
  //
  // HONEST TRADE-OFF: this costs typo detection. `no-undef` catches `FFADE_OUTT` on a loose const
  // and CANNOT catch `FFADE.OUTT` on a property. Accepted because the alternative — deleting the
  // three unused names — leaves a partial flag list that is worse documentation than no list, and
  // the object is used exactly twice, both here, where a typo fails visibly at the first fade.
  var FFADE = { IN: 1, OUT: 2, MODULATE: 4, STAYOUT: 8, PURGE: 16 };
  function _um(name) { return new (globalThis.__s2pkg_usermessages.UserMessage)(name); }
  var Fade = {
    // opts: { duration, holdTime?, color?, flags? }. duration/holdTime are engine fade units
    // (tuned at the human visual test); color is a packed RGBA fixed32 (default opaque black).
    to: function (slot, opts) {
      opts = opts || {};
      return _um("CUserMessageFade")
        .setInt("duration",  opts.duration  != null ? opts.duration  : 1024)
        .setInt("hold_time", opts.holdTime  != null ? opts.holdTime  : 0)
        .setInt("flags",     opts.flags     != null ? opts.flags     : (FFADE.OUT | FFADE.PURGE))
        .setInt("color",     opts.color     != null ? opts.color     : 0xFF000000)
        .send(slot);
    },
    blind: function (slot, duration) {
      var d = duration != null ? duration : 2000;
      return Fade.to(slot, { duration: d, holdTime: d, flags: FFADE.OUT | FFADE.PURGE, color: 0xFF000000 });
    }
  };
  var Shake = {
    // opts: { amplitude, frequency, duration }. command 0 = start.
    to: function (slot, opts) {
      opts = opts || {};
      return _um("CUserMessageShake")
        .setInt("command",     opts.command   != null ? opts.command   : 0)
        .setFloat("amplitude", opts.amplitude != null ? opts.amplitude : 10.0)
        .setFloat("frequency", opts.frequency != null ? opts.frequency : 1.5)
        .setFloat("duration",  opts.duration  != null ? opts.duration  : 1.0)
        .send(slot);
    }
  };
  // HintText: best-effort. The exact scalar CS2 hint message resolves during the shim/live gate;
  // if a clean TextMsg-family message isn't available this is a no-op-returning send (Fade + Shake
  // are the load-bearing sugar). Field wiring is confirmed/tuned at the live gate.
  var HintText = {
    to: function (slot, text) {
      var m = _um("CUserMessageTextMsg");
      return m.setInt("dest", 4 /* HUD_PRINTCENTER-ish; tuned live */).setString("param", String(text)).send(slot);
    }
  };

  // --- Center-screen text: SourceMod PrintCenterText / PrintCenterTextAll, plus CS2's alert line and
  // the HTML center panel. TextMsg `dest` values are CS2's HUD_PRINT* (Swiftly's MessageType uses the
  // same numbers: Center 4, Alert 6). `param` is a repeated field; setString appends to it.
  var HUD_PRINTCENTER = 4, HUD_PRINTALERT = 6;
  function textMsg(dest, text) {
    return _um("CUserMessageTextMsg").setInt("dest", dest).setString("param", String(text));
  }
  var CenterText = {
    to: function (slot, text) { return textMsg(HUD_PRINTCENTER, text).send(slot); },
    toAll: function (text) { return textMsg(HUD_PRINTCENTER, text).sendAll(); },
  };
  var AlertText = {
    to: function (slot, text) { return textMsg(HUD_PRINTALERT, text).send(slot); },
    toAll: function (text) { return textMsg(HUD_PRINTALERT, text).sendAll(); },
  };

  // CenterHtml — the `show_survival_respawn_status` panel, whose loc_token renders as HTML. The client
  // paints it for one frame per event, so a frame handler re-fires it to each slot until its time is up
  // (the same thing Swiftly's SendCenterHTML and the rockthevote tally do). The handler is subscribed
  // only while some message is showing, in the context of the plugin that showed it, so the ledger
  // tears it down at that plugin's unload. One message per slot per plugin: a later call replaces it.
  // Recipients are connected clients, not Player.fromSlot (which needs a live pawn): dead, spectating
  // and not-yet-spawned humans see the panel too, and a message survives a respawn.
  var centerHtml = {};          // slot -> { html, until (ms) }
  var centerHtmlCount = 0;
  var centerHtmlSub = null;
  function centerHtmlEvents() { return (__s2require("@s2script/sdk/events") || {}).Events; }
  function centerHtmlClient(slot) {
    var clients = globalThis.__s2pkg_clients && globalThis.__s2pkg_clients.Clients;
    var c = clients ? clients.fromSlot(slot) : null;
    return c && !c.isBot ? c : null;              // bots render nothing; skip the per-frame fire
  }
  function centerHtmlFrame() {
    var ev = centerHtmlEvents();
    var now = Date.now();
    for (var k in centerHtml) {
      var e = centerHtml[k];
      var slot = Number(k);
      var c = centerHtmlClient(slot);
      if (now >= e.until || !c) { delete centerHtml[k]; centerHtmlCount--; continue; }
      if (ev) ev.fireToClient(slot, "show_survival_respawn_status", { loc_token: e.html, duration: 1, userid: c.userId });
    }
    if (centerHtmlCount <= 0 && centerHtmlSub) { centerHtmlCount = 0; centerHtmlSub.dispose(); centerHtmlSub = null; }
  }
  function centerHtmlSet(slot, html, seconds) {
    var secs = seconds === undefined ? 5 : Number(seconds);
    if (!(secs > 0)) return CenterHtml.clear(slot);
    if (!centerHtmlClient(slot)) return false;
    if (!centerHtml[slot]) centerHtmlCount++;
    centerHtml[slot] = { html: String(html), until: Date.now() + secs * 1000 };
    if (!centerHtmlSub) {
      var frame = globalThis.__s2pkg_frame && globalThis.__s2pkg_frame.OnGameFrame;
      if (!frame) { delete centerHtml[slot]; centerHtmlCount--; return false; }
      centerHtmlSub = frame.subscribe(centerHtmlFrame);
    }
    return true;
  }
  var CenterHtml = {
    to: function (slot, html, seconds) { return centerHtmlSet(slot, html, seconds); },
    toAll: function (html, seconds) {
      var any = false;
      var clients = globalThis.__s2pkg_clients && globalThis.__s2pkg_clients.Clients;
      var all = clients ? clients.all() : [];
      for (var i = 0; i < all.length; i++) {
        if (all[i].isBot) continue;
        if (centerHtmlSet(all[i].slot, html, seconds)) any = true;
      }
      return any;
    },
    clear: function (slot) {
      if (!centerHtml[slot]) return false;
      delete centerHtml[slot]; centerHtmlCount--;
      return true;
    },
  };

  // A small curated set of known-good BUILT-IN CS2 soundevents (convenience + the sound-demo).
  // CS2 soundevent names live exclusively HERE (the game layer), never in core/src. The audible
  // verify is a human-client test (bots have no audio) — tune/extend these names at that gate.
  var Sounds = {
    Ping:       "UI.PlayerPing",
    PingUrgent: "UI.PlayerPingUrgent",
    Ak47Shot:   "Weapon_AK47.Single",
    DeagleShot: "Weapon_DEagle.Single",
  };

  // Merge (not overwrite) — csitem.generated.js (and any other prelude concatenated
  // ahead of this IIFE) may have already populated globalThis.__s2pkg_cs2 (e.g. CsItem).
  // sceneNodeOf(ref) — the world transform of ANY entity (every CBaseEntity has the
  // m_CBodyComponent -> m_pSceneNode chain), reusing the generated SceneNode wrapper the pawn nav
  // installs. Lets a plugin read e.g. an info_teleport_destination's absRotation without offsets.
  // Grenades.emit(kind, opts) — spawn a live, already-thrown grenade projectile (Swiftly
  // EmitGrenade). The item def index comes from the kind, never the caller. The owner must be a
  // PAWN: the factories read it as a CBaseCombatCharacter, so a controller would be the wrong
  // object; a Player is mapped to its pawn and anything else is refused.
  function grenadeVector(value, fallback) {
    if (value === undefined || value === null) return fallback ? { x: 0, y: 0, z: 0 } : null;
    var c = Array.isArray(value) ? [+value[0], +value[1], +value[2]] : [+value.x, +value.y, +value.z];
    for (var i = 0; i < 3; i++) if (!isFinite(c[i]) || Math.abs(c[i]) > 3.4028234663852886e38) return null;
    return { x: c[0], y: c[1], z: c[2] };
  }
  var Grenades = {
    emit: function (kind, opts) {
      var entry = Object.prototype.hasOwnProperty.call(grenadeCalls, kind) ? grenadeCalls[kind] : null;
      if (!entry) { warn("Grenades.emit: unknown grenade kind '" + kind + "'"); return null; }
      if (!entry[0]) return null;
      opts = opts || {};
      var origin = grenadeVector(opts.origin, false);
      var angles = grenadeVector(opts.angles, true);
      var velocity = grenadeVector(opts.velocity, true);
      var spin = grenadeVector(opts.angularVelocity, true);
      if (!origin || !angles || !velocity || !spin) { warn("Grenades.emit: origin, angles and velocities must be three finite numbers"); return null; }
      var owner = opts.owner === undefined ? null : opts.owner;
      if (owner instanceof Player && !(owner = owner.pawn)) return null;   // no body to throw from
      if (owner !== null && !(owner instanceof Pawn)) { warn("Grenades.emit: owner must be a Pawn, a Player or null"); return null; }
      if (owner !== null && !owner.ref.isValid()) return null;
      var ownerRef = owner ? owner.ref : null;
      if (kind === "smokegrenade") {
        var team = opts.team === undefined ? (owner ? owner.teamNum : 0) : opts.team;
        return entry[0](origin, angles, velocity, spin, ownerRef, entry[1], (team | 0)) || null;
      }
      return entry[0](origin, angles, velocity, spin, ownerRef, entry[1]) || null;
    },
  };

  var sceneNodeGetter = (Object.getOwnPropertyDescriptor(Pawn.prototype, "sceneNode") || {}).get;
  function sceneNodeOf(ref) {
    if (!ref || !sceneNodeGetter || !ref.isValid()) return null;
    return sceneNodeGetter.call({ ref: ref });
  }

  globalThis.__s2pkg_cs2 = Object.assign({}, globalThis.__s2pkg_cs2, { Pawn: Pawn, sceneNodeOf: sceneNodeOf, Player: Player, Events: (__s2require("@s2script/sdk/events") || {}).Events, ChatColors: ChatColors, HideHud: HideHud, Activity: Activity, pickPlayer: pickPlayer, Beam: Beam, GameRules: GameRules, Teams: Teams, RoundEndReason: RoundEndReason, WinPanelFinalEvent: WinPanelFinalEvent, Fade: Fade, Shake: Shake, HintText: HintText, CenterText: CenterText, AlertText: AlertText, CenterHtml: CenterHtml, TriggerZone: TriggerZone, Sounds: Sounds, Grenades: Grenades, Particles: Particles, MapGroups: MapGroups });

  // The ctx namespaces this game package contributes (core's generic extension point in
  // prelude.js merges these into every plugin's ctx). Each factory gets the prelude's ledger
  // registrar, so ctx.gameRules.onTerminateRound is torn down at unload like any other
  // subscription. The hook NAMES here must match the `hooks` keys declared for "@s2script/cs2"
  // in games/cs2/gamedata/game.cs2.jsonc — degrade is graceful (a WARN, never a crash) if they drift,
  // but the handler simply never fires. (Pickup gates are not a ctx namespace; see `items` below.)
  globalThis.__s2pkg_game_ctx = {
    gameRules: function (reg, viaId) {
      return {
        onTerminateRound: function (h) {
          reg(viaId(function () { return __s2_hook_on("@s2script/cs2", "onTerminateRound", h); }));
        },
      };
    },
    players: function (reg, viaId) {
      return {
        onRespawn: function (h) {
          reg(viaId(function () { return __s2_hook_on("@s2script/cs2", "onRespawn", h); }));
        },
      };
    },
  };

  // Load-window free APIs: import { gameRules, players } from "@s2script/cs2".
  // Proxies look up the current plugin's merged ctx at call time (same window as command()).
  if (typeof globalThis.__s2_game_ns === "function") {
    globalThis.__s2pkg_cs2.gameRules = globalThis.__s2_game_ns("gameRules");
    globalThis.__s2pkg_cs2.players = globalThis.__s2_game_ns("players");
  }

  // import { items } from "@s2script/cs2" — pickup gates on the trusted `canAcquire` engine
  // function, folded by the legacy.acquire.v1 package adapter (js/adapters/acquire.js). There is
  // no ctx.items: the subscription is made directly, owned and torn down by the host ledger of
  // the calling plugin. Registration keeps the load-window contract of the former namespace.
  var acquireGate = globalThis.__s2pkg_cs2_adapters && globalThis.__s2pkg_cs2_adapters.acquire;
  var acquirePawns = { maxPlayers: MAX_PLAYERS, forSlot: function (slot) { return Pawn.forSlot(slot); } };
  function acquireSubscriber(phase, api) {
    return function (handler) {
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: " + api + " outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: " + api + " requires a handler function");
      if (!acquireGate) {
        console.log("[s2script] WARN: " + api + ": the pickup-gate adapter is not packaged, so this handler will not fire");
        return;
      }
      acquireGate.subscribe(phase, handler, acquirePawns);
    };
  }
  globalThis.__s2pkg_cs2.items = Object.freeze({
    onCanAcquire: acquireSubscriber("pre", "items.onCanAcquire()"),
    onCanAcquirePost: acquireSubscriber("post", "items.onCanAcquirePost()"),
  });

  // import { chat } from "@s2script/cs2" — who can read whose chat, on the trusted
  // `playerCanHearChat` engine function folded by the cs2.chat-visibility.v1 package adapter
  // (js/adapters/chat-visibility.js). Same load-window and ledger contract as `items`.
  var chatGate = globalThis.__s2pkg_cs2_adapters && globalThis.__s2pkg_cs2_adapters.chatVisibility;
  function chatPlayer(ref) { return ref ? new Player(ref) : null; }
  globalThis.__s2pkg_cs2.chat = Object.freeze({
    onCanHear: function (handler) {
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: chat.onCanHear() outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: chat.onCanHear() requires a handler function");
      if (!chatGate) {
        console.log("[s2script] WARN: chat.onCanHear(): the chat-visibility adapter is not packaged, so this handler will not fire");
        return;
      }
      chatGate.subscribe(handler, chatPlayer);
    },
  });

  // import { weapons } from "@s2script/cs2" — weapon pickup, switch and drop gates on the trusted
  // `weaponCanUse`, `weaponCanSwitch` and `weaponDrop` engine functions, folded by the
  // cs2.weapon-can-use.v1 / cs2.weapon-can-switch.v1 / cs2.weapon-drop.v1 package adapters
  // (js/adapters/weapon-*.js). Same load-window and ledger contract as `items`.
  var weaponAdapters = globalThis.__s2pkg_cs2_adapters || {};
  function weaponGate(gate, api) {
    return function (handler) {
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: " + api + " outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: " + api + " requires a handler function");
      if (!gate) {
        console.log("[s2script] WARN: " + api + ": the weapon hook adapter is not packaged, so this handler will not fire");
        return;
      }
      gate.subscribe(handler, acquirePawns, Weapon.fromEntity);
    };
  }
  globalThis.__s2pkg_cs2.weapons = Object.freeze({
    onCanUse: weaponGate(weaponAdapters.weaponCanUse, "weapons.onCanUse()"),
    onCanSwitchTo: weaponGate(weaponAdapters.weaponCanSwitch, "weapons.onCanSwitchTo()"),
    onDrop: weaponGate(weaponAdapters.weaponDrop, "weapons.onDrop()"),
  });

  // import { movement } from "@s2script/cs2" — each player's movement tick on the trusted
  // `processMove` engine function, delivered by the cs2.process-move.v1 package adapter
  // (js/adapters/process-move.js). Same load-window and ledger contract as `items`.
  var moveGate = weaponAdapters.processMove;
  function moveSubscriber(phase, api) {
    return function (handler) {
      if (!globalThis.__s2_load_ctx) throw new Error("s2script: " + api + " outside the load window");
      if (typeof handler !== "function") throw new TypeError("s2script: " + api + " requires a handler function");
      if (!moveGate) {
        console.log("[s2script] WARN: " + api + ": the movement adapter is not packaged, so this handler will not fire");
        return;
      }
      moveGate.subscribe(phase, handler, acquirePawns);
    };
  }
  globalThis.__s2pkg_cs2.movement = Object.freeze({
    onProcessMove: moveSubscriber("pre", "movement.onProcessMove()"),
    onProcessMovePost: moveSubscriber("post", "movement.onProcessMovePost()"),
  });

  // Crash reporter: push the game identity into the engine-generic breadcrumb (spec §5 — the
  // game package supplies the value IN; core never knows the game). Best-effort: absent natives
  // (an older core) degrade silently.
  if (typeof __s2_crash_set_game === "function" && typeof __s2_server_build === "function") {
    __s2_crash_set_game("cs2", __s2_server_build());
  }
})();
