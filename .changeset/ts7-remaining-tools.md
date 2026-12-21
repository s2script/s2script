---
"@s2script/sdk": patch
---

The remaining SDK tools read source with TypeScript 7: the doc model and doc coverage
analyzers, inline `Engine.fromSignature` / `Engine.fromVirtual` extraction, the engine-function
file parser and `s2s migrate engine-functions`. The SDK no longer installs TypeScript 5.

Behaviour is the same with two small differences. An `@example` whose code contains `@@` is no
longer cut short in the doc model. A malformed `gamedata/functions.jsonc` reports JSON.parse's
message instead of the TypeScript parser's.
