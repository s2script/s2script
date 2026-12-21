#!/usr/bin/env bash
# Lint core/js/ — the engine-generic prelude that core bakes in with include_str!.
#
# The gate that earns its keep here is `no-undef` against globals DERIVED from core's own source
# (see core/js/oxlint.config.ts): the prelude runs in a bare V8 context where the only globals are
# the ones core installs, so a native referenced from JS that Rust does not register is a silent
# runtime failure — `undefined is not a function` on whichever code path happens to hit it, which
# may be none of the ones CI exercises. This catches it at build time, in BOTH directions: a typo in
# the JS, and a native renamed in Rust whose JS caller was not updated.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "  linting core/js/ (globals derived from core/src/*.rs)"
# oxlint picks up the oxlint.config.ts beside the files it lints, and that config's override globs
# resolve relative to the config file — so run it from core/js/ rather than passing -c from the root.
# The config is TypeScript, loaded by node: Node 22.14 needs the same strip-types switch the SDK test
# and codegen gates use.
export NODE_OPTIONS="${NODE_OPTIONS:+$NODE_OPTIONS }--experimental-strip-types --no-warnings"
(cd core/js && npx --no-install oxlint .)

# games/cs2/js/ TOO. pawn.js runs in the RAW context scope, not the plugin CJS wrapper, so it reaches
# core's natives as bare globals exactly like the core prelude — and a native renamed in Rust breaks
# it just as silently. This gate was cited during review as covering pawn.js when it did not; the
# first run over that directory found five dead bindings.
echo "  linting games/cs2/js/ (same derivation, the CS2 game-package prelude)"
# The game config also imports the SDK's JSONC reader (.ts), under the same switch.
(cd games/cs2/js && npx --no-install oxlint .)

echo "PASS: core/js + games/cs2/js lint clean"
