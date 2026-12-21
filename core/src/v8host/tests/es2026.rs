//! ES2026 for plugins, proven at runtime: the embedded V8 loads the bundle `s2s build` emits for
//! `examples/es2026-plugin` and runs `using`, `Map.prototype.getOrInsert`, `Math.sumPrecise` and
//! `Iterator.concat` as written (no down-levelling, no polyfill).
//!
//! The fixture is that bundle, byte for byte: `packages/sdk/test/es2026.test.mjs` fails when it
//! drifts from what the SDK builds, and says how to regenerate it.
use super::*;

#[test]
fn the_es2026_example_bundle_loads_and_runs() {
    LOG.lock().unwrap().clear();
    init(logger).unwrap();
    load_plugin_js("es2026", include_str!("fixtures/es2026-plugin.js"), "{}");
    let logs = LOG.lock().unwrap().join("\n");
    shutdown();
    // sumPrecise gives exactly 0.6 where `+` gives 0.6000000000000001, and the two `using`
    // scopes were disposed in reverse declaration order when their block ended.
    assert!(logs.contains("[es2026] attackers=2 total=0.6 closed=inner,outer"), "{logs}");
}
