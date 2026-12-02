import type { EntityRef, EntityKeyValueMap } from "@s2script/sdk/entity";
import type { PrecacheContext } from "@s2script/sdk/sound";

/** A JSON value: what crosses between a plugin and a cs_script. Values are copied, never shared. */
export type PointScriptValue =
  | null
  | boolean
  | number
  | string
  | PointScriptValue[]
  | { [key: string]: PointScriptValue };

/** Options for {@link PointScript.spawn}. */
export interface PointScriptSpawnOptions {
  /** The entity's targetname, so map logic (and {@link PointScript.find}) can address it. */
  targetname?: string;
  /** Where the entity sits. Default the world origin. */
  origin?: { x: number; y: number; z: number } | [number, number, number];
  /** Orientation (pitch yaw roll). Default 0 0 0. */
  angles?: { x: number; y: number; z: number } | [number, number, number];
  /** Extra point_script keyvalues. */
  keyvalues?: EntityKeyValueMap;
}

/**
 * A point_script entity running a cs_script: CS2's own in-game JavaScript, the scripts maps ship.
 *
 * The script file must be in the session's resource manifest, so add it in `OnPrecache` with
 * {@link PointScript.precache}. Without that the entity still spawns, but the game logs
 * `Failed to load cs_script` and the script never runs; `spawn` cannot tell the two apart.
 * The script itself is a compiled `.vjs_c` under `scripts/` (in an addon or loose in `csgo/`).
 *
 * The script runs in the game's script VM, not in your plugin. {@link PointScript.get} and
 * {@link PointScript.set} copy global variables across as JSON in the game's VM (Linux servers
 * only for now). Only `globalThis` properties are reachable: a top-level `let`/`const` in a
 * module is not a global, so the script must publish what it shares, e.g.
 * `globalThis.state = { round: 0 }`.
 *
 * The entity belongs to the game world: it survives your plugin's unload and a round restart,
 * and is gone at map change. Call {@link PointScript.remove} when you are done.
 *
 * @example
 * import { PointScript } from "@s2script/cs2";
 * import type { PrecacheContext } from "@s2script/sdk/sound";
 *
 * export function OnPrecache(ctx: PrecacheContext) {
 *   PointScript.precache(ctx, "scripts/countdown.vjs");
 * }
 *
 * const script = PointScript.spawn("scripts/countdown.vjs", { targetname: "countdown" });
 * script?.set("config", { seconds: 30 });
 * script?.input("start");                       // Instance.OnScriptInput("start", ...)
 * const left = script?.get("state");            // whatever the script stored in globalThis.state
 */
export declare class PointScript {
  private constructor();
  /** The backing point_script entity. */
  readonly ref: EntityRef;
  /** The entity still exists. */
  isValid(): boolean;
  /**
   * Fire the script's `Instance.OnScriptInput(handler, ...)` callback (the `RunScriptInput`
   * entity input). Delivered through the entity I/O queue, so it runs after this call returns.
   * False on a stale entity or an empty handler name.
   */
  input(handler: string, activator?: EntityRef): boolean;
  /**
   * A copy of the script's global variable `name` (`globalThis[name]`), through `JSON.stringify`
   * in the game's VM. `undefined` when the entity is gone, the script did not load, the variable
   * is unset or not serialisable (a function, a symbol), the script threw, or the server is not
   * Linux.
   */
  get<T extends PointScriptValue = PointScriptValue>(name: string): T | undefined;
  /**
   * Set the script's global variable `name` to a copy of `value` (`JSON.parse` in the game's VM).
   * The script sees a plain object: class instances lose their prototype, `undefined` members are
   * dropped. False when the value has no JSON form (undefined, a function, a BigInt, a cycle) or
   * for the same reasons {@link PointScript.get} reads `undefined`.
   */
  set(name: string, value: PointScriptValue): boolean;
  /** Remove the entity. False if it is already gone. */
  remove(): boolean;

  /**
   * The keyvalue and manifest path of a script: `"scripts/x.js"` and `"scripts/x.vjs_c"` both
   * become `"scripts/x.vjs"`.
   */
  static path(script: string): string;
  /**
   * Add the script to the resource manifest. Call it from `OnPrecache` for every script you
   * spawn later. Returns what {@link PrecacheContext.add} returns.
   */
  static precache(ctx: PrecacheContext, script: string): boolean;
  /** Create and spawn a point_script running `script`. Null if the entity could not be made. */
  static spawn(script: string, opts?: PointScriptSpawnOptions): PointScript | null;
  /** Wrap an existing point_script (one the map placed, for example). Null for any other entity. */
  static from(ref: EntityRef): PointScript | null;
  /** Every point_script with this targetname. */
  static find(targetname: string): PointScript[];
  /** Every point_script in the world, the map's own included. */
  static all(): PointScript[];
}
