---
"@s2script/sdk": minor
---

`s2s build` runs its residual safety rules itself instead of through ESLint. The three live rules (`s2script/no-floating-promise-in-factory`, `s2script/no-bigint-in-interface-payloads`, `s2script/no-await-in-raw-view`) are now checks over the typecheck gate's own program, with the same rule names and messages. The BigInt check now also covers contract-typed handles (`TypedPublishHandle.emit`/`dispatch`, `TypedInterfaceHandle` methods), the free `publish()` function, and handles reached through `?.` or a null check. `s2script/no-ctx-escape` is no longer enforced at build time: it guarded the retired `plugin((ctx) => ...)` form, and the runtime seal still throws.

`eslint` and `@s2script/eslint-plugin` are no longer dependencies of the SDK, and the build no longer reads a project's own `eslint.config.*`. A project that relied on the build to run extra ESLint rules must run ESLint itself.
