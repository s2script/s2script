---
"@s2script/sdk": minor
---

Plugins and libraries typecheck against ES2026 and can use `using`.

The typecheck gate, `tsconfig.base.json` and the `s2s create` scaffolds now use
`target: "ES2026"` and `lib: ["ES2026", "ESNext.Disposable"]`, so `using` / `await using`,
`Map.prototype.getOrInsert`, `Math.sumPrecise`, `Iterator.concat`, `Error.isError` and the rest
of the ES2026 library are available. The runtime's V8 already has all of them.

Bundles keep `using` as written instead of lowering it to helper calls, and `.s2lib` bundles
move from an ES2020 target to the same one plugins use. esbuild is bumped to 0.28.

The bundler no longer lets esbuild read a project's `tsconfig.json`, which was already
editor-only for the typecheck. What that changes:

- Every bundle opens with `"use strict"`. Before, only a project whose tsconfig set `strict`
  got it, so a project without it now runs in strict mode (a write to a frozen object throws).
- `useDefineForClassFields: false` is ignored. Class fields always use define semantics, which
  is what the typecheck already assumed; a field redeclared in a subclass without an
  initializer is reset to `undefined` after the base constructor ran.
- `paths` and `baseUrl` are still honoured, read through `extends`, so an import that resolves
  only through them keeps bundling.

An existing project's own `tsconfig.json` is not rewritten: set `target` to `ES2026` and `lib`
to `["ES2026", "ESNext.Disposable"]` there for the editor to match the build.
