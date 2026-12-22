---
"@s2script/sdk": patch
---

The typecheck gate no longer sets `baseUrl`; its `paths` entries are absolute instead. TypeScript 7 rejects `baseUrl`, and this keeps the gate's resolution identical on TypeScript 5.
