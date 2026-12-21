---
"@s2script/sdk": minor
---

New command: `s2s migrate toolchain [dir] [--dry-run]` moves an existing plugin, library or workspace to the oxlint and TypeScript 7 toolchain that `s2s create` scaffolds. It deletes an `eslint.config.*` that is still the s2script scaffold (an added `ignores` list is carried into `.oxlintrc.json`), removes the `eslint` and `@s2script/eslint-plugin` devDependencies, writes `.oxlintrc.json` and adds `oxlint`, `oxlint-tsgolint` and a `lint` script, moves a `typescript` devDependency below 7 to the SDK's version, and in every `tsconfig*.json` removes `baseUrl`, makes `paths` relative and moves `target`/`lib` to ES2026 where they still hold an old scaffold value. It prints each change, can be re-run, leaves a hand-written ESLint config in place with a warning (along with its `eslint` devDependencies, its `typescript` version and each tsconfig's `target`/`lib`, so ESLint and `tsc` keep running), and never edits source files.

`s2s build` now prints a one-line warning on stderr while the project has a scaffold `eslint.config.*` or a `tsconfig.json` that sets `baseUrl`, naming this command; it stops once the command has nothing left to change. The build itself is unaffected.
