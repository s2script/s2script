---
"@s2script/sdk": minor
---

The typecheck gate runs on TypeScript 7.1. `s2s build` now checks a plugin, extracts its interface contracts, derives `publishes` and runs the residual safety rules through the native compiler (`typescript/sync`), with one compiler process shared by a whole workspace build. A plugin typechecks roughly five times faster, and the SDK depends on `typescript` 7.1.2.

Diagnostics keep their codes and positions. The text of a few messages follows TypeScript 7: long types are abbreviated differently and the members of a union can be listed in another order. A plugin whose entry file does not exist now fails the typecheck with TS6053 instead of failing later in the bundler. Contract hashes are unchanged: union variants keep the order TypeScript 5 gave them.
