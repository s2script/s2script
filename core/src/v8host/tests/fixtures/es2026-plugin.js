"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// examples/es2026-plugin/src/plugin.ts
var plugin_exports = {};
__export(plugin_exports, {
  OnPluginStart: () => OnPluginStart
});
module.exports = __toCommonJS(plugin_exports);
function section(name, closed) {
  return {
    [Symbol.dispose]() {
      closed.push(name);
    }
  };
}
function tally(hits) {
  const byAttacker = /* @__PURE__ */ new Map();
  for (const [attacker, damage] of hits) {
    byAttacker.getOrInsert(attacker, []).push(damage);
  }
  return byAttacker;
}
function OnPluginStart() {
  const closed = [];
  let total = 0;
  let attackers = 0;
  {
    using _outer = section("outer", closed);
    using _inner = section("inner", closed);
    const firstHalf = [["alice", 0.1], ["bob", 0.2]];
    const secondHalf = [["alice", 0.3]];
    const byAttacker = tally(Iterator.concat(firstHalf, secondHalf));
    attackers = byAttacker.size;
    total = Math.sumPrecise(Iterator.concat(...byAttacker.values()));
  }
  console.log(`[es2026] attackers=${attackers} total=${total} closed=${closed.join(",")}`);
}
