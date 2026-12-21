#!/usr/bin/env bash
# Lint the repo's own TypeScript (and its .mjs tests and tools) with oxlint, type-aware.
#
# The config is the root .oxlintrc.json, which is the SDK's recommended config
# (packages/sdk/src/lint/oxlint-recommended.ts) plus this repo's ignore list — written by
# scripts/sync-oxlintrc.mjs and pinned to it by packages/sdk/test/oxlint-root-config.test.mjs.
# So the base plugins, the examples and the SDK are held to the rules `s2s create` hands a new
# plugin: a dropped promise, a promise passed where void is expected, or an unused binding fails.
#
# core/js and games/cs2/js are not covered here; check-core-js-lint.sh lints those with their own
# configs. Type-aware rules need the oxlint-tsgolint backend, a root devDependency.
set -euo pipefail
cd "$(dirname "$0")/.."

# --quiet: errors only. oxlint's default `correctness` category also reports warnings; they do
# not fail the gate, and printing them here would bury the finding that does. Run
# `npx oxlint packages plugins examples tools` to see them.
npx --no-install oxlint --quiet packages plugins examples tools

echo "PASS: packages/ plugins/ examples/ tools/ lint clean"
