---
"@s2script/sdk": minor
---

`s2s create` and `s2s create --workspace` scaffold oxlint instead of ESLint. A new project gets an `.oxlintrc.json` with the recommended s2script rule list, `oxlint` and `oxlint-tsgolint` as devDependencies, and a `lint` script; it no longer gets `eslint.config.mjs`, `eslint` or `@s2script/eslint-plugin`. The recommended list makes `typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/await-thenable` and `no-unused-vars` errors (unused variables are allowed in test files) and turns off `typescript/unbound-method`, `unicorn/no-new-array`, `unicorn/no-useless-spread` and `no-control-regex`. Linting stays separate from `s2s build`, which needs no linter installed.

`@s2script/eslint-plugin` is retired and receives no further releases. Existing projects can remove it, `eslint` and their `eslint.config.*`; the rules it carried run inside `s2s build`.
