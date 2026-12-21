// es2026-plugin — the newer JavaScript a plugin can use as written.
//
// Plugins typecheck against ES2026 and run on V8 14.9, which has all of it natively:
//   - `using`               — a resource released when its block ends, even on a throw
//   - Map.getOrInsert       — read a key, storing a default the first time
//   - Math.sumPrecise       — a float sum without accumulated rounding error
//   - Iterator.concat       — chain iterables without building an array
//
// Build it:   npx @s2script/sdk build examples/es2026-plugin
//
// core/src/v8host/tests/es2026.rs loads the bundle this builds and asserts the line it logs,
// so keep the two in step (packages/sdk/test/es2026.test.mjs says how when they drift).

/** A scope that logs how long it lived. `using` calls `[Symbol.dispose]` when the block ends. */
function section(name: string, closed: string[]): Disposable {
  return {
    [Symbol.dispose]() {
      closed.push(name);
    },
  };
}

/** Damage dealt per attacker, the kind of tally a round-end summary keeps. */
function tally(hits: Iterable<readonly [string, number]>): Map<string, number[]> {
  const byAttacker = new Map<string, number[]>();
  for (const [attacker, damage] of hits) {
    byAttacker.getOrInsert(attacker, []).push(damage);
  }
  return byAttacker;
}

export function OnPluginStart(): void {
  const closed: string[] = [];
  let total = 0;
  let attackers = 0;
  {
    using _outer = section("outer", closed);
    using _inner = section("inner", closed);

    const firstHalf: (readonly [string, number])[] = [["alice", 0.1], ["bob", 0.2]];
    const secondHalf: (readonly [string, number])[] = [["alice", 0.3]];
    const byAttacker = tally(Iterator.concat(firstHalf, secondHalf));

    attackers = byAttacker.size;
    // 0.1 + 0.2 + 0.3 is 0.6000000000000001 with `+`; sumPrecise gives 0.6.
    total = Math.sumPrecise(Iterator.concat(...byAttacker.values()));
  }
  // Disposal runs in reverse declaration order, like nested try/finally.
  console.log(`[es2026] attackers=${attackers} total=${total} closed=${closed.join(",")}`);
}
