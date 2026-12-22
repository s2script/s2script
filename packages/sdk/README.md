# @s2script/sdk

The **s2script SDK** — the TypeScript types and the `s2s` CLI for building
[Source 2](https://developer.valvesoftware.com/wiki/Source_2) / Counter-Strike 2 server plugins.

s2script is a plugin framework for Source 2 games, loaded via
[Metamod:Source](https://www.sourcemm.net/). This package is what you develop against; the runtime
ships with the server addon.

## Quickstart

```bash
npx @s2script/sdk create my-plugin
cd my-plugin
npm run build          # → dist/<id>.s2sp
```

Copy the `.s2sp` into `addons/s2script/plugins/` on a running server and it loads immediately —
re-drop to hot-reload, delete to unload. No restart.

```ts
import { command, hook } from "@s2script/sdk";
import type { Client } from "@s2script/sdk";

export function OnPluginStart(): void {
  command("hello", (cmd) => {
    cmd.reply("hello from s2script");
  });
  hook.on("player_spawn", (ev) => {
    console.log("spawned", ev.getPlayerSlot("userid"));
  });
}

export function OnClientPostAdminCheck(client: Client): void {
  client.chat("welcome");
}
```

For an existing plugin with `s2script.gamedata` declarations, run
`npx @s2script/sdk migrate engine-functions [plugin-dir]`. The command analyzes the v1 declarations
and source references, reports ambiguities, and writes `gamedata/functions.jsonc` only when the
declared contract can be converted without loss. It refuses an existing destination unless you pass
`--force`. Its JSON report lists files actually changed and the package/source edits you must make
manually, including removal of the old `s2script.gamedata` field and authored engine permissions
when adopting the v2 file. A successful conversion does not verify that the v1 declaration listed
every native argument or that the resulting call works on the current game build. The command alone
does not provide the runtime compatibility facades for old source code. V1 entity hooks are refused
because their callbacks may receive a null receiver, which the current v2 receiver contract cannot
preserve. With `--force`, the report identifies the exact create-or-replace path; concurrent prior
existence cannot be established by the atomic rename.

For a project created before the move to oxlint and TypeScript 7, run
`npx @s2script/sdk@latest migrate toolchain [dir]` (add `--dry-run` to preview). It updates the
project's own tooling files and never touches sources: it deletes an unmodified scaffold
`eslint.config.*` and removes the `eslint` and `@s2script/eslint-plugin` devDependencies, writes
`.oxlintrc.json` with the recommended rules and adds `oxlint`, `oxlint-tsgolint` and a `lint`
script, moves a `typescript` devDependency below 7 to the SDK's version, and in every
`tsconfig*.json` removes `baseUrl`, makes `paths` relative, and moves `target`/`lib` to ES2026
where they still hold an old scaffold value. A hand-written ESLint config is left in place with a
warning, and so are its `eslint` devDependencies, the `typescript` version it needs and each
tsconfig's `target`/`lib`. The command
prints each change and is safe to run again. `s2s build` works without it, and prints a one-line
reminder while there is a scaffold `eslint.config.*` or a `baseUrl` tsconfig left to migrate.

This package is **types-only** — the engine injects the implementation at load time, and
`s2s build` marks `@s2script/*` external rather than bundling it. Capabilities are imported as
per-capability subpaths (`@s2script/sdk/entity`, `@s2script/sdk/timers`, `@s2script/sdk/clients`, …);
game-specific schema types ship separately in
[`@s2script/cs2`](https://www.npmjs.com/package/@s2script/cs2).

Not every package is a plugin: `npx @s2script/sdk create --library` scaffolds a **library** —
build-time TypeScript a plugin bundles *into* its own `.s2sp` rather than something the host
loads on its own. Add a published one to a plugin with `npx @s2script/sdk add <name>`, which
vendors its code and types rather than adding an npm dependency (see
[`examples/library-package`](../../examples/library-package) +
[`library-consumer`](../../examples/library-consumer)).

## Linting

`s2s build` runs its own safety checks after the typecheck and needs no linter. For editor and
CI feedback, a scaffolded project lints with [oxlint](https://oxc.rs/docs/guide/usage/linter):
`create` writes an `.oxlintrc.json` with the recommended s2script rule list, adds `oxlint` and
`oxlint-tsgolint` (the type-aware backend) as devDependencies, and adds a `lint` script.

```bash
npm run lint        # oxlint, using .oxlintrc.json
```

The recommended list keeps oxlint's default correctness rules and makes these errors:
`typescript/no-floating-promises`, `typescript/no-misused-promises`, `typescript/await-thenable`,
and `no-unused-vars` (off in test files). It turns off `typescript/unbound-method`,
`unicorn/no-new-array`, `unicorn/no-useless-spread` and `no-control-regex`. A workspace has one
`.oxlintrc.json` at its root; member plugins find it by oxlint's upward search.

To add it to an existing project, install `oxlint` and `oxlint-tsgolint`, copy the
`.oxlintrc.json` from a fresh scaffold, and remove `eslint.config.*`, `eslint` and
`@s2script/eslint-plugin`. That package is retired; the rules it carried run inside `s2s build`.

## Workspaces

A directory whose root `package.json` carries an `s2script.workspace.plugins` glob list — next to
npm's own `workspaces` field — is a **workspace**: a repo holding several plugins that build,
publish, and version together.

```json
{
  "name": "my-server-plugins",
  "private": true,
  "workspaces": ["plugins/*", "packages/*"],
  "s2script": { "workspace": { "plugins": ["plugins/*"] } }
}
```

```bash
npx @s2script/sdk create --workspace my-server-plugins
cd my-server-plugins
npx @s2script/sdk create shop      # detects the workspace, writes plugins/shop (no per-plugin devDeps)
npm install                        # links every member into node_modules
npx @s2script/sdk build            # every plugin, dependency order; --filter <pattern> to narrow
npx @s2script/sdk deploy           # build + publish, skipping `private` and already-shipped versions
npx @s2script/sdk version          # applies pending changesets, cascading sibling version ranges
```

Finding no `s2script.workspace` marker above the target directory, every command behaves exactly as
it does today — workspace mode is opt-in by construction. `s2s build <one-plugin-dir>` (naming a
specific plugin rather than the root) always stays single-plugin mode even inside a workspace;
`--filter` is the workspace-mode way to narrow to a subset, by package name (`@me/shop`, `@me/*`) or
by path glob (`plugins/sh*`). `--stamp-version <v>` (build-only) rewrites every plugin's version
*and* the sibling ranges that would otherwise break.

**Sibling interfaces need no `.s2script/types/` copy.** npm already symlinks every workspace member
into `node_modules` — declared as a dependency or not — so a consumer's `import type { ShopAPI }
from "@me/shop"` resolves straight to `@me/shop`'s own published `types` file under
`moduleResolution: "bundler"`, no config and no copy required. Contrast this with depending on a
**registry** package (`s2s add @edge/admin-core`): that pulls the producer's `.d.ts` down into your
own `.s2script/types/<dep>/index.d.ts`, because a registry producer isn't sitting in the same
checkout — a byte-copy (hashed into `manifest.compiledAgainst`, compared with the producer's
published hash at load, where a mismatch warns and only members that actually changed fail when used) is the only way your build can see its shape at all, and it goes stale the
moment the producer's interface changes until you re-run `s2s add`. A workspace sibling's contract
can never go stale that way: the file your build resolves to *is* the producer's current contract,
on the same disk, in the same commit. If a plugin still carries a pre-migration
`.s2script/types/<dep>/` copy after joining a workspace, the live sibling wins and the build warns
that the copy is now dead weight.

**`private: true` means built, never published.** Ordinary npm/Changesets semantics, not a new
field: `s2s build` builds every plugin in a workspace regardless of `private`, but `s2s deploy`
prints a per-plugin plan that skips a `private: true` package by name instead of shipping it. That's
what lets a workspace hold a large first-party or in-house plugin suite that must never reach the
public registry — build it, drop the `.s2sp`s into your own server, never `s2s deploy` it. (`s2s
deploy <dir>` on a single private plugin outside a workspace refuses the same way.) To publish a
package that only your org can see, use npm's other mechanism, `access`, instead (see Publishing).

### Bundles

A workspace whose plugins only make sense together (a game mode split into several plugins) can
publish as one **bundle**: the registry lists it as a single entry, installs it with one command,
and records which member versions each release pinned. Make the workspace root the bundle:

```json
{
  "name": "@edge/jailbreak",
  "version": "1.0.0",
  "workspaces": ["plugins/*"],
  "s2script": {
    "kind": "bundle",
    "workspace": { "plugins": ["plugins/*"] },
    "bundle": { "optional": ["@edge/jailbreak-gangperks"] }
  }
}
```

- **Members** are the workspace's non-private plugins, and must share the bundle's scope. A bundle
  has no code of its own, so the root has no `main` and must not be `private`.
- **`s2s deploy`** at the root publishes the members first, each claiming the bundle, then the
  bundle itself, pinning every member to the version just built. The plan shows it as the last row.
  A bundle version already published with different member versions is refused before anything
  uploads — bump it.
- **`s2s version`** bumps the bundle whenever a member is released, by the largest member bump.
- **`s2s install @edge/jailbreak`** installs the required members (and whatever they depend on);
  `--with @edge/jailbreak-gangperks` adds an optional one. `s2s add` refuses a bundle: depend on a
  member's interface instead.
- A plugin already published **before** it joined a bundle must be republished at a new version
  from the bundle's workspace, so that its registry entry carries the claim.

#### Several bundles in one workspace

To combine several bundled monorepos (say a TTT and a Jailbreak, each its own bundle) into one
parent repo with one `.changeset/` and one release, make the parent the only workspace and list
each bundle's directory under `s2script.workspace.bundles`:

```json
{
  "name": "@edge/servers",
  "private": true,
  "workspaces": ["ttt/plugins/*", "ttt/packages/*", "jb/plugins/*", "jb/packages/*"],
  "s2script": {
    "workspace": { "plugins": ["ttt/plugins/*", "jb/plugins/*"], "bundles": ["ttt", "jb"] }
  }
}
```

Each listed directory keeps a package.json that describes its bundle and nothing else:

```json
{
  "name": "@edge/jailbreak",
  "version": "1.0.0",
  "s2script": { "kind": "bundle", "bundle": { "optional": ["@edge/jailbreak-gangperks"] } }
}
```

- A bundle's **members** are the non-private plugins under its directory. A plugin under no listed
  directory is published on its own, in no bundle.
- The descriptor must **not** keep `s2script.workspace` (s2s would stop there and treat it as a
  separate workspace) and must not itself be a workspace package. Drop the child's own
  `workspaces`, lockfile and `.changeset/` too: npm and changesets only read the parent's.
- **`s2s version`** at the parent bumps each bundle by the largest bump among its own members, and
  `s2s deploy` publishes every bundle after its members. A member that fails to publish holds back
  only its own bundle.
- The root and a listed directory cannot both be bundles, and bundle directories cannot nest.

The membership claim travels in the registry upload only — the `.s2sp` manifest the runtime loads
is unchanged, and the runtime has no notion of bundles.

### Development snapshots

For an ephemeral CI checkout, `s2s version --snapshot` assigns prerelease versions without
consuming `.changeset/*.md`, writing changelogs, or changing stable release intent:

```bash
# First successful development release: snapshot every workspace package and bundle.
s2s version --snapshot dev.12.gabcdef123456 --output next.json

# Later releases: compare against the last successfully published source commit.
s2s version --snapshot dev.13.g123456abcdef \
  --since <previous-source-sha> --snapshot-state previous.json --output next.json
s2s build
s2s deploy --ci
```

The identifier must be a safe semver prerelease identifier, starting with a letter. Use a
monotonically increasing sequence and source hash; retry a source with the same identifier.
Snapshot versions are `0.0.0-<identifier>`, so every stable release sorts above them, including
packages and bundles whose stable version is still `0.0.0`. `publishConfig.access` and `private`
remain unchanged. Private workspace packages are included in version planning and builds, and
remain excluded from publication.

`--since` uses committed Git changes through `HEAD` and must name an ancestor of `HEAD`. A source
or contract change selects its owning package plus every transitive npm, `s2script.libraries`,
hard-interface and optional-interface consumer. Interface edges use the published interface name,
which may differ from the package name. Shared product source selects the nested packages it
serves; root build/runtime/release tooling and lockfiles conservatively select the whole workspace.
Documentation, tests and changesets alone select no packages. Each bundle follows its selected
members, while a bundle descriptor change selects that bundle. For a root bundle, metadata-only
edits select the bundle; changes to its workspace or build configuration select every member.
Deleted or renamed package
manifests fail explicitly; reconcile membership and start a fresh snapshot checkpoint when
removing packages.

The previous report supplies the effective versions of unchanged packages, so a new bundle keeps
its unchanged members pinned to their already published snapshots. Sibling build dependencies
are pinned to those effective versions. Before assigning a snapshot, `publishes: "self"` becomes
an explicit map of its authored interface version; independent interface versions and runtime
dependency ranges stay authored. Rebuilding affected consumers therefore refreshes their
`compiledAgainst` hashes while retaining the interface versions the runtime expects.

`--output` writes a JSON report atomically after all manifest edits succeed:

```json
{
  "schemaVersion": 1,
  "source": "<full HEAD commit SHA>",
  "id": "dev.13.g123456abcdef",
  "packages": [
    {
      "name": "@edge/example",
      "version": "0.0.0-dev.13.g123456abcdef",
      "path": "plugins/example",
      "kind": "plugin",
      "private": false,
      "access": "restricted"
    }
  ],
  "versions": { "@edge/example": "0.0.0-dev.13.g123456abcdef" }
}
```

`packages` contains only this run's new snapshots, including private shared code; `kind` is
`plugin`, `library`, or `bundle`, and `access` is omitted when not authored. `path` is a directory
relative to the workspace root (`.` for a root bundle). `versions` contains every current package
and bundle, including unchanged versions. On a same-source retry with its prior state and
`--since`, `packages` is empty and every published version is restored to the checkout. A prior
state missing an unchanged package's effective version is refused before any manifest is edited.

Persist the report as the next checkpoint only after publication succeeds, including for a no-op
run. If supplied, `--snapshot-state` must exist, and its source must match `--since`. Omit both
for the first release. All three options (`--since`, `--snapshot-state`, `--output`) are optional
in snapshot mode; state/output paths resolve from the command's working directory. Output must
not overwrite tracked source or workspace metadata. Snapshot edits belong only in the temporary
checkout; regular `s2s version` continues to apply stable changesets as before.

## Publishing

`s2s deploy` builds the package and publishes it to the registry. Its page on s2script.com
is filled in from what you already keep beside your code:

- **README:** `README.md` next to `package.json` (found the way npm finds one, up to 100,000
  characters). Each deploy that carries one replaces the page's README.
- **Source link:** package.json's standard `repository` field, in any npm form.
  `{ "url": …, "directory": … }` links straight into a monorepo directory.
- **Config:** the `s2script.config` block, shown as a table of options with their defaults.
  Options marked `"sensitive": true` keep their default off the page.

The README and `repository` travel with the deploy, not inside the `.s2sp`: the runtime never sees
them. A deploy without them leaves what the page already shows, so a README or link set on the
site stays until a deploy replaces it.

**Source.** Like `npm publish`, every deploy also uploads the package's source as an npm-shaped
tarball (every file under `package/`), downloadable from the package page. Files are chosen with
npm's own rules: package.json `files` if present, otherwise everything minus `.npmignore` (or
`.gitignore` where there is no `.npmignore`); package.json, README and LICENSE are always in;
`node_modules`, `.git`, `.npmrc` and lockfiles never are. One deliberate difference: `.env` files
are never packed. `s2s pack --dry-run` lists exactly what a deploy would send, and `s2s pack`
writes the tarball (`<scope>-<name>-<version>.tgz`). The source of a public package is public, so
check that list before the first deploy.

**Restricted packages.** As on npm, a scoped package can be published **restricted**: only the
members of its org can see or install it, and everyone else gets a 404. Use
`s2s deploy --access restricted`, or `"publishConfig": { "access": "restricted" }` in package.json
(the flag wins). Access is fixed when the package is first published. A deploy that names none
keeps the current one. Before uploading, the CLI checks that the registry can keep the package
restricted, and refuses otherwise, so it never goes out public by accident. `s2s install` and
`s2s add` send your login, so members install restricted packages as usual. A server that only
installs should use a read-only token (s2script.com → Deploy tokens) as `S2SCRIPT_TOKEN`.

## Servers

A game server lists its registry plugins as npm-style `dependencies` in
`addons/s2script/plugins.json`, with a `plugins-lock.json` beside it. These are npm's shapes under
their own names, so npm never treats the folder as a Node project. From the game directory,
`s2s install <name>[@range]` adds a plugin (creating `plugins.json` the first time, like npm). Plain
`s2s install` installs exactly the lock, and `s2s update` moves each plugin to the newest version
its range allows. `s2s server init` writes both files from plugins already installed. The runtime
runs the same update at every startup before loading plugins (`"autoUpdate": false` turns it off).
See [INSTALL.md](https://github.com/s2script/s2script/blob/main/docs/INSTALL.md).

## Docs

**[s2script.com/docs](https://s2script.com/docs)** — getting started, guides, and the full API
reference. Source and issues: [GitHub](https://github.com/s2script/s2script).

## License

MIT OR Apache-2.0

### Typed plugin interfaces

Opt in with `s2script.interfaceProtocol: 2`, export a self-contained `Contract` with `methods` and
`forwards: { EventName: Notification<Payload> }`, then use `publish(name, implementation)` and
`use(name)` without caller-selected generics. `s2s build` generates the name association and checks
wire schemas; `s2s add` obtains only a plugin dependency's types. Include the generated
`.s2script/interfaces.d.ts` in existing projects' tsconfig files. Protocol 2 needs host API 3.

CJS module evaluation runs before the host opens its load window. Register publications,
subscriptions, binding maps and optional watches inside `OnPluginStart`. Exported handler
functions and imports can remain at module top level.

Inline handlers infer their payload from the provider:

```ts
import { use } from "@s2script/sdk/plugin";
export function OnPluginStart(): void {
  use("@demo/racing").on("OnRunFinished", event => console.log(event.elapsedMs));
}
```

Use an explicit binding map when a named local export has a different name from the provider
forward. The returned subscription disposes the whole map:

```ts
import { bindForwards, command } from "@s2script/sdk";
export function OnRaceFinished(event: { elapsedMs: number }): void {
  console.log(event.elapsedMs);
}
export function OnPluginStart(): void {
  const racing = bindForwards("@demo/racing", { OnRunFinished: OnRaceFinished });
  command.server("sm_disable_racing", () => racing.dispose());
}
```

`bindForwards` requires a hard plugin dependency. Optional providers continue to attach through
`watchOptional`, where named local functions can be passed to the supplied `service.on`.
See [the complete migration guide](https://github.com/s2script/s2script/blob/main/docs/PLUGIN_INTEROP.md)
for supported types, copying, dispatch, and compatibility limits.


Use `Hook<Payload>` for synchronous decisions and `Transform<Payload, WritableKeys>` for
validated shallow patches. Producers call `dispatch`; notifications use `emit`. All crossings
copy supported wire values. Listeners must return synchronously, and invalid/throwing listeners
contribute Continue. Nested crossings stop at 32 active calls. Retained optional services throw
`InterfaceUnavailable` after detach; reacquire through `watchOptional` on each provider generation
and own resources in its scope. `tryUse` is a one-time lookup.

For an existing consumer, declare the provider under `s2script.pluginDependencies` or
`optionalPluginDependencies`, run `s2s add <provider>`, include `.s2script/interfaces.d.ts`, and
rebuild with `s2s build`. Acquisition needs only the verified declaration. Rebuild and deploy the
producer and consumers together for protocol 2; API 3 hosts still accept legacy API-2/protocol-1
archives, while old API-2 hosts reject new API-3 builds. See the
[acceptance workspace](https://github.com/s2script/s2script/tree/main/tools/interop-acceptance)
for executable examples and the separate live verification sequence.
