# Building s2script from source

Everything a contributor needs: build the runtime, run the gate suite, work with the vendored
SDKs, and drive the Docker live gate.

If you only want to *run* s2script on a server, you do not need this file — grab a
[release zip](https://github.com/s2script/s2script/releases) and follow
[`INSTALL.md`](INSTALL.md).

> **Read this first.** A build made on your host machine will **not load on a real CS2 server**.
> The host build is for local development and tests only; anything you deploy must come from the
> [sniper build](#building-for-the-server-steam-runtime--glibc-231).

---

## Repository layout

```
core/         Rust engine core (cdylib, embeds V8). Engine-generic — never imports games/*.
shim/         C++ Metamod plugin. Owns every Source 2 touchpoint: sigscan, KHook,
              detours, protobuf reflection, vtable RTTI.
games/cs2/    CS2 game-package prelude (generated schema + nav accessors).
packages/     npm-published: @s2script/sdk (types + the `s2s` CLI), @s2script/cs2.
plugins/      The base-plugin suite; plugins/disabled/ holds the opt-in ones.
examples/     Worked examples (not shipped) — see README.md.
tools/        Dev/treadmill tooling: schema-dump, s2bench, crash-test (not shipped).
gamedata/     Regenerable engine facts: signatures, offsets, schema/event/item catalogs.
scripts/      Build, gate (check-*.sh), sniper build, rcon.py, package/release.
docker/       CS2 dev server + database sidecars.
third_party/  Vendored hl2sdk + Metamod:Source + Breakpad submodules (pinned, patch-capable).
```

---

## Prerequisites

- **Linux x86-64** — the only supported target. Windows is not supported.
- **clang / clang++** — any recent version (used by the CMake shim build)
- **cmake ≥ 3.20**
- **cargo / rustc** — stable
- **Node ≥ 22.14.0** — for the SDK/CLI and plugin builds
- **docker** — for the sniper build, the live gate, and `make ci-js` (`scripts/test-gate.sh` asserts on the compose files)

---

## Build

```bash
git clone https://github.com/s2script/s2script.git
cd s2script
git submodule update --init --recursive   # vendored hl2sdk + Metamod:Source
npm ci                                    # locked root TypeScript parser for game-package packaging

make all      # = core + shim + package
```

The individual targets:

| Target | What it does |
|---|---|
| `make core` | `cargo build --release` → `target/release/libs2script_core.so` (Rust cdylib, embeds V8). **First run downloads the V8 prebuilt, ~130 MB**; later runs are fast. |
| `make shim` | `cmake -S shim -B build/shim` + build → `build/shim/s2script.so` (the Metamod plugin) |
| `make package` | `scripts/package-addon.sh` → assembles `dist/addons/` |
| `make clean` | `cargo clean` + removes `build/` and `dist/` |

After `make package`:

```
dist/addons/
  metamod/
    s2script.vdf
  s2script/
    bin/linuxsteamrt64/
      libs2script_core.so
      s2script.so
    gamedata/
      core/             # common / engine.source2 / game.cs2 + master.gamedata.jsonc
      sdkhooks/         # native extension facts
    game-packages.json  # target selection and verified artifact hashes
    game-packages/cs2/
      index.js          # ordered package bootstrap, ending in its module export map
      gamedata.json     # verified owner/master/target documents
      trusted-functions.json # package-owned functions: acquire, HUD click, damage
      engine-functions.json # only for an explicitly authored functionsFile; CS2 does not ship one yet
    plugins/            # base .s2sp plugins (release) / drop zone
    configs/            # empty — must be writable at runtime
    data/               # empty — must be writable at runtime
```

### Tests

```bash
cargo test -p s2script-core        # core unit + in-isolate suite
```

Single-threading is already forced by `RUST_TEST_THREADS = "1"` in `.cargo/config.toml` — the
in-isolate frame tests share process-global capture buffers, so **do not** pass `--test-threads`
yourself.

---

## The gate suite

Run it before every PR. These are exactly the two scripts CI runs — local green means CI green.

```bash
make ci           # both suites
make ci-native    # scripts/ci-native.sh — boundary + nameleak + sigscan + licenses, cargo build/test, shim
make ci-js        # scripts/ci-js.sh — codegen freshness, plugin typecheck, examples-coverage, activity/antiflood/gate tests
```

`.github/workflows/ci-native.yml` and `ci-js.yml` each run one of those two scripts and nothing
else, so a new gate is added to the script, never to the workflow YAML. `npm ci` (the
`package-lock.json` drift guard) is CI-only — run `CI=1 make ci-js` to include it.
`make check-boundary` still runs the core→games boundary check on its own.
`ci-native.sh` is split into shards (`rust`, `fixtures`, `engine-function`, `runtime`) that
share no build outputs; CI runs one parallel job per shard, and `scripts/ci-native.sh <shard>`
runs just one locally. With no argument it runs them all, which is what `make ci-native` does.

The boundary checks are the load-bearing ones: the core is engine-generic and must never learn a
CS2 name. Dependencies point one way — game → core, never core → game.
`scripts/check-game-package-boundary.sh` extends that to production core/shim: no package id, no
prelude path, no bespoke damage path (run `--self-test` to prove it still catches a planted leak).

---

## Building for the server (Steam Runtime / glibc 2.31)

The CS2 dedicated server runs under **Steam Runtime 3 "sniper"** (Debian 11, glibc 2.31). Binaries
built on a modern host link against `GLIBC_2.34`+, and Metamod refuses to load them:

```
version 'GLIBC_2.32' not found ... [META] Loaded 0 plugins
```

Build inside a matching-glibc container instead:

```bash
npm ci  # host checkout, before mounting it into the container
docker run --rm -v "$PWD:/repo" -w /repo \
  -v s2script-cargo:/usr/local/cargo/registry \
  rust:bullseye bash /repo/scripts/build-sniper.sh
```

`scripts/build-sniper.sh` installs g++/cmake, rebuilds `core` + `shim`, repackages `dist/`, and
prints the resulting GLIBC requirement (must be ≤ 2.31 — currently `s2script.so` needs only
`GLIBC_2.14` and `libs2script_core.so` `GLIBC_2.30`). The named cargo volume avoids re-downloading
the V8 prebuilt on every run. Both direct addon packaging and the sniper script check the
bind-mounted root `node_modules/typescript` before package generation and fail with a root
`npm ci` instruction if it is absent. The release workflow installs locked dependencies before
the Docker build.

**This is the canonical build for anything that touches a real server.**

The resulting `s2script.so` requires **stock Metamod plugin API 18 support** (KHook).
No dependency patch or private host build is required. Use a compatible official release;
check every other native plugin's PLAPI compatibility when updating the server. The vendored
Metamod/KHook pins are unchanged upstream source used for development and reproducible tests.
See [installation](INSTALL.md#prerequisites) for the official-archive option and its explicit
checksum/API confirmation. `.s2sp` plugins reload inside resident s2script; update native
libraries by stopping and restarting the server.

---

## Building plugins

```bash
npx @s2script/sdk build <dir>      # from a plugin dir → dist/<id>.s2sp
./scripts/build-base-plugins.sh    # every first-party plugin under plugins/
```

`build-base-plugins.sh` builds `plugins/*` and `plugins/disabled/*` (examples/ and tools/ are not
packaged). Pass `VERSION=0.1.2` (or `$1`) to stamp every plugin's `package.json` to a release tag
before building, so the `.s2sp` manifests match the runtime zip.

`s2s build` typechecks and then runs its own safety checks (`s2script/no-floating-promise-in-factory`,
`s2script/no-bigint-in-interface-payloads`, `s2script/no-await-in-raw-view`); it needs no linter
installed. Linting is a separate, optional step on [oxlint](https://oxc.rs/docs/guide/usage/linter):
`s2s create` and `s2s create --workspace` write an `.oxlintrc.json` holding the SDK's one
recommended rule list (`packages/sdk/src/lint/oxlint-recommended.ts`), add `oxlint` and
`oxlint-tsgolint` (the type-aware backend) as devDependencies, and add a `lint` script, so
`npm run lint` and the oxlint editor extension report the same findings. A workspace has one
config at its root that covers every plugin. The recommended list makes floating promises,
misused promises, awaiting a non-thenable and unused variables errors (unused variables are
allowed in tests). `@s2script/eslint-plugin` is retired and ESLint is not used anywhere.

### Moving an existing project to the current toolchain

A project created before the move to oxlint and TypeScript 7 still builds: `s2s build` never read
its `tsconfig.json`, and no longer reads its `eslint.config.*`. What goes stale is the tooling
around the build (the editor, `npm run lint`, the project's own `tsc`). One command updates it:

```bash
npx @s2script/sdk@latest migrate toolchain [dir] --dry-run   # print what would change
npx @s2script/sdk@latest migrate toolchain [dir]             # apply it
```

`dir` is a standalone plugin or library, or a workspace root (a workspace member resolves to its
root); it defaults to the current directory. The command prints one line per change, can be run
again at any time, and only edits configuration files, never sources:

- **`eslint.config.{js,mjs,cjs,ts}`** is deleted when it is the s2script scaffold, or the scaffold
  plus an `ignores` list (the list is carried into `.oxlintrc.json`). A config with anything else
  in it is left alone, along with what it needs to keep running (the `eslint` devDependencies,
  the current `typescript` version, since typescript-eslint does not run on TypeScript 7, and each
  tsconfig's `target` and `lib`, since ES2026 needs TypeScript 7), and the
  command warns that `s2s build` no longer reads it. Delete the file and run the command again to
  finish.
- **`package.json`**: the `eslint` and `@s2script/eslint-plugin` devDependencies are removed
  (root and workspace members); `oxlint` and `oxlint-tsgolint` are added at the root, with a
  `lint` script if there is none (a `lint` script that only ran `eslint` becomes `oxlint`); a `typescript` devDependency below 7 moves to the version the
  SDK itself uses.
- **`.oxlintrc.json`** is written at the root with the recommended rule list, unless an oxlint
  config already exists under any name oxlint reads (`.oxlintrc.json`, `.oxlintrc.jsonc`,
  `oxlint.config.ts`, `oxlint.config.mts`).
- **`tsconfig*.json`** (every one outside `node_modules`, plus any config they `extends`):
  `baseUrl` is removed and `paths` are rewritten relative to the file, since TypeScript 7 has no
  `baseUrl`; a file whose `baseUrl` applied to inherited `paths` gets those paths restated so
  they keep resolving to the same files; `target` and `lib` move to
  `ES2026` and `["ES2026", "ESNext.Disposable"]` only where they still hold a value an old
  scaffold wrote (`ES2020` or `ES2024`). Comments and layout are kept.

Afterwards run your package manager's install to update the lockfile, then `npm run lint`. The
recommended rules are stricter than the old ESLint set (unhandled promises are errors), so the
first lint run may report findings in code that builds fine. Until a project is migrated,
`s2s build` prints a one-line warning when it sees a scaffold `eslint.config.*` or a
`tsconfig.json` that sets `baseUrl`, that is, only while the command still has something to change.

---

## Docker live gate

The live gate runs the addon on a real CS2 dedicated server (`joedwards32/cs2`). It is **not
automated** — a human drives it and records the result.

> The first `up` triggers a ~30 GB CS2 download.

### One-time setup

Install a compatible **stock official Metamod release** into `docker/metamod/` using the
[archive and installer instructions](INSTALL.md#prerequisites). This does not require building
Metamod locally. The installer records schema 2 provenance and artifact hashes, rejects stale
or malformed artifacts, and retains a full previous tree for rollback.

For reproducible development tests, an optional build (not part of CI) copies the pinned upstream sources
without modifying them. It derives PLAPI from checked headers and emits an
`unmodified-source` manifest after successful binary validation:

```bash
# Requires AMBuild 2.2+ and Steam Runtime 3 / Debian bullseye. The pinned Metamod predates s2sdk,
# so the script fetches the pinned alliedmodders/hl2sdk cs2 commit into build/metamod-pinned/hl2sdk
# (or set HL2SDKCS2=<path> to an existing checkout).
docker run --rm -v "$PWD:/repo" -w /repo \
  -v s2script-cargo:/usr/local/cargo/registry \
  rust:bullseye bash -lc 'export S2_SNIPER_ENV=1; bash /repo/scripts/build-metamod-pinned.sh'
python3 scripts/verify-metamod-artifact.py \
  --tree build/metamod-pinned/tree \
  --manifest build/metamod-pinned/metamod-build.json
# Optional use of that source build in the local development server:
sudo docker compose -f docker/docker-compose.yml stop cs2
S2_METAMOD_TREE="$PWD/build/metamod-pinned/tree" \
S2_METAMOD_BUILD_MANIFEST="$PWD/build/metamod-pinned/metamod-build.json" \
  bash scripts/cloud/install.sh --metamod-only
sudo docker compose -f docker/docker-compose.yml start cs2
```

The source copy disables AMBuild auto-versioning and records the checked upstream commits;
it never applies a patch or creates fabricated source history. `--prepare-only` tests source
preparation without a compiler and leaves no success manifest. A failed rebuild also removes
the previous success manifest so old output cannot satisfy a new build attempt.

The source-bound acceptance builder invokes `test-khook-sniper-build.sh` itself.
Bound that inner build with `S2_BUILD_CPUS=2 S2_BUILD_MEMORY=8g S2_BUILD_JOBS=2
CARGO_BUILD_JOBS=2`; `S2_BUILD_IMAGE=rust@sha256:<verified-digest>` selects the
operator's verified Bullseye image. These environment values reach the actual
Docker invocation, and the two job limits reach the build container. Job counts
must be positive integers and are validated before expensive work. Explicit
`S2_BUILD_JOBS` bounds both shim and probe CMake builds. Unset values preserve CI's
existing Docker/image and compiler defaults. Record the selected image digest and
limits alongside artifact hashes; an argv-capture test is not a native build.

`bash scripts/test-khook-sniper-build.sh` builds shim/core and the
optimized probe in the compatibility environment and validates their ELF/GLIBC requirements.
These builds do not establish live `.s2sp` reload, process shutdown or human-assisted acceptance.
The disposable build container uses Debian's signed snapshot from
`20260831T235959Z` for bullseye and bullseye-security to keep package indexes
and downloads consistent during their move out of the live mirrors.

### Run it

```bash
make docker-test                          # docker compose -f docker/docker-compose.yml up
docker logs -f s2script-cs2

python3 scripts/rcon.py "meta list"       # 127.0.0.1:27015, password s2script
python3 scripts/rcon.py "sv_hibernate_when_empty 0" "bot_quota 1"
```

A hibernating LAN server barely fires `GameFrame`, so get a map ticking before you expect any
per-frame behaviour.

To pick up a rebuilt addon:

```bash
docker compose -f docker/docker-compose.yml restart cs2
```

Use `restart` — **not** `--force-recreate`, which resets `gameinfo.gi`.

`docker/pre.sh` re-runs `patch-gameinfo.sh` on every boot, so the Metamod SearchPath self-heals
even on a first boot. To re-apply it by hand (idempotent):

```bash
docker exec s2script-cs2 /patch-gameinfo.sh
```

### A second server per worktree

Any linked worktree can run its own server alongside the primary, sharing the one ~74 GB install:

```bash
cd ~/projects/s2script-<slice>
scripts/package-addon.sh              # build this worktree's dist/addons/s2script first
scripts/gate.sh up                    # its own container + a port in 27016-27030
python3 scripts/rcon.py --port <N> "meta list"
scripts/gate.sh down                  # stop, keep the clone
scripts/gate.sh destroy               # stop and delete the clone
```

`gate.sh up` reflink-clones `docker/cs2-data` into the worktree's gitignored `.gate/` — sub-second
and effectively zero real disk on btrfs. Each instance is a *full independent* install, which is
why two servers never corrupt each other. (`du` reports ~74 GB per clone; that is reflinked extents
counted per file. `df` is the truth.)

Point a gate at some other addon build:

```bash
scripts/gate.sh up --addons   <dir>   # <dir> holds metamod/ + s2script/ (e.g. an unpacked release zip)
scripts/gate.sh up --s2script <dir>   # <dir> IS the s2script folder
```

Knobs `gate.sh` does not write to `gate.env` — set them in the environment, which takes precedence
over `--env-file`:

```
GATE_MAXPLAYERS=<n>      # default 12
GATE_STARTMAP=<map>      # default de_inferno
GATE_DAMAGE_SELFTEST=1   # default 0 — NOTE: the primary defaults to 1
```

**Update day.** The primary updates `docker/cs2-data` on boot. Instance clones do not follow it,
and letting an instance update itself costs that clone real disk. So: update the primary, then
`gate.sh destroy` + `gate.sh up` each instance — re-cloning is sub-second, updating in place is not.

---

## Vendored SDKs

Three upstream trees are pinned git submodules under `third_party/`:

| Submodule | Remote | Branch |
|---|---|---|
| `third_party/hl2sdk` | https://github.com/s2script/s2sdk | `s2script-cs2` |
| `third_party/metamod-source` | https://github.com/alliedmodders/metamod-source | `master` |
| `third_party/breakpad` | https://github.com/google/breakpad | — (SHA pin; no tracking branch) |

`third_party/hl2sdk` holds s2sdk, AlliedModders' successor to hl2sdk for Source 2 (hl2sdk's
`cs2` branch stopped updating in October 2026). It is our fork: `s2script-cs2` is upstream `cs2`
plus any fix we need before upstream merges it. The path keeps its old name so scripts and docs
don't churn. (metamod-source has no `dev` branch; `master` is where development happens. Breakpad is a
GitHub mirror of the Chromium-hosted project; we pin a commit, not a branch.) The pinned SHAs are
whatever the submodule pointers say — `git submodule status` is the source of truth.

The SDK is a **patch-capable** dependency, not a trusted one: it lags Valve, so own your
schema/offset layer rather than believing the SDK's game-class fields.

### Bumping a submodule

```bash
git -C third_party/hl2sdk fetch
git -C third_party/hl2sdk checkout <newsha>
git add third_party/hl2sdk
git commit -m "chore: bump hl2sdk to <newsha>"
```

### Patching the SDK

- Commit the fix on the fork's `s2script-cs2` branch (cherry-pick the upstream PR when there is
  one), push it, and bump the submodule to that commit.
- To take upstream changes, merge upstream `cs2` into `s2script-cs2`. Never rebase or
  force-push it: older s2script commits pin its SHAs, and a rewritten branch orphans them.
- Carried now: nothing. alliedmodders/s2sdk#116 (the Oct 22 2026 `IVEngineServer2` slot-65
  insertion) was carried until upstream merged it; `s2script-cs2` now equals upstream `cs2`.
- Every carried fix is reviewed and tracked in the update-day fire drill.

**Interface version strings live in the `gamedata/` tree** (owner-scoped: `gamedata/core/` for
what shim+core name in source, `games/cs2/gamedata/` for the CS2 game package's own facts), never
hardcoded in C++ or Rust. When a game update changes one, fix the owning gamedata file — and
confirm the new value with `meta interfaces` on the live server, which is ground truth over the SDK
headers. See [`re-strategy.md`](re-strategy.md) for the full doctrine.

---

## Releasing

Two independent trains:

```bash
./scripts/package-release.sh <version>    # runtime zip (binaries + base plugins), after a sniper build
npm run changeset                         # @s2script/* npm packages (types + CLI)
npm run version-packages
npm run release
```

- **Runtime zip + base plugins** ride `git tag v*`; plugins are stamped to that tag at build time.
- **`@s2script/*` npm packages** publish independently via Changesets when `packages/` change.
  Pick only the packages that actually changed (see [`.changeset/README.md`](../.changeset/README.md)).
  Publishing uses **npm trusted publishing (OIDC)** from
  [`.github/workflows/changesets.yml`](../.github/workflows/changesets.yml) — there is no `NPM_TOKEN`.

Plugin-only work needs no changeset; package-only work needs no tag.

---

## Constraints & gotchas

**The host build is dev-only.** Covered above, and worth repeating because it is the single most
common way to lose an afternoon: host-built binaries fail to load on the server with a `GLIBC_2.3x
not found` from Metamod and `[META] Loaded 0 plugins`. Use the sniper build for anything deployed.

**The V8 `149.4.0` pin.** The stock V8 prebuilt for v150+ uses local-exec TLS
(`R_X86_64_TPOFF32`), which the linker rejects when building a `-shared` object (`cannot be used
with -shared`). The `149.4.0` prebuilt was built with `v8_monolithic_for_shared_library=true` and
links cleanly into our cdylib. To move past it: wait for a prebuilt that restores that flag, or
build from source with
`V8_FROM_SOURCE=1 GN_ARGS=v8_monolithic_for_shared_library=true cargo build`.

**Resident cdylib + platform-once.** `libs2script_core.so` is linked with `-Wl,-z,nodelete` so it
stays mapped for the process lifetime even when Metamod unloads the C++ shim.
`s2script_core_init` initializes the V8 `Platform` exactly once (guarded); `s2script_core_shutdown`
disposes only the Isolate + Context, never the platform. That is what makes a `meta load` after a
`meta unload` create a fresh isolate on the still-live platform instead of crashing.

**`configs/` and `data/` must be writable.** The host auto-generates plugin config JSON and creates
SQLite files there. Under a fully read-only addon tree the write fails degrade-safe (defaults only,
no crash), but the config file is never generated. In the Docker gate the addon is bind-mounted
`:ro` so the host owns the plugins dir, which means `configs/` needs a nested read-write mount
layered over the `:ro` parent (Docker resolves nested mounts by longest target path).

**Every CS2 update wipes `gameinfo.gi`.** The Metamod SearchPath entry is dropped and the addon
loads zero plugins until it is re-patched. In Docker this self-heals via `docker/pre.sh`; on a real
server it is a manual step — see [`INSTALL.md`](INSTALL.md).
