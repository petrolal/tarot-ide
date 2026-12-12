# Design

## Context

See `proposal.md` - Why/What Changes for motivation and scope. Relevant existing facts that shape this design:

- `.nvmrc` pins Node `24.22.3`; `package.json#packageManager` pins `pnpm@12.16.0`.
- `build-linux-x64` in `.github/workflows/tarot-release.yml` builds `../VSCode-linux-x64` via `pnpm exec gulp vscode-linux-x64-min`, then `vscode-linux-x64-prepare-deb`/`-build-deb` (and `-rpm`) package it, using `apt-get install build-essential libx11-dev libxkbfile-dev libsecret-1-dev libkrb5-dev fakeroot rpm dpkg-dev` for native deps.
- The `release` job in the same workflow runs `softprops/action-gh-release` and attaches `*.deb`, `*.rpm`, `*.zip`, and `SHA256SUMS` to a GitHub Release for each `v*` tag.
- `product.applicationName` is `tarot`; the `.deb` installs under a prefix derived from that name (`usr/share/<applicationName>-<debArch>`-style paths handled by `prepareDebPackage` in `build/gulpfile.vscode.linux.ts`), plus `resources/linux/code.desktop`/`code.png` for desktop integration.
- Nothing in the repo today references Nix/NixOS; there is no `flake.nix`.

## Goals / Non-Goals

**Goals:**
- Let a NixOS developer build Tarot IDE from source using only `nix develop` (no `apt`/manual headers).
- Let a NixOS/Nix-profile user install a working `tarot` binary via `nix build`/`nix profile install`, sourced from the project's own signed release artifacts.
- Keep the Nix packaging logic testable in CI against the artifact the CI run itself just produced, not only against already-published releases.

**Non-Goals** (see proposal.md for the user-facing framing of these):
- A fully from-source, network-isolated Nix derivation that rebuilds Electron/Tarot IDE inside the Nix sandbox.
- A NixOS/Home Manager module.
- `aarch64-linux` or Darwin outputs.

## Decisions

### 1. Repackage the CI-built `.deb`, don't rebuild from source in the Nix sandbox
Nix derivations build in a network-isolated sandbox, but `pnpm install` needs the npm registry and Electron's own postinstall needs to download a prebuilt Electron binary. Reproducing that inside a sandboxed derivation requires vendoring the entire `pnpm` dependency graph and the Electron binary through Nix fetchers (`pnpm2nix`-style tooling) - a materially larger, separate effort. Fetching the already-built `.deb` and repairing it with `autoPatchelfHook` is the same approach nixpkgs itself uses for `vscode`, `vscodium`, and other Electron-based editors, so it's a well-trodden path rather than a novel one.

**Alternative considered**: build from source with a vendored pnpm store (`pnpm2nix`/`mkPnpmPackage`). Rejected for v1 as disproportionate effort versus the goal (installable binary); left as explicit future work in the proposal's non-goals.

### 2. Unpack via `dpkg-deb -x`, not an `ar`/`tar` reimplementation
A `.deb` is an `ar` archive of `control.tar.*` + `data.tar.*`. `dpkg` is available as a normal nixpkgs package and works as a `nativeBuildInputs` tool inside a sandboxed derivation (pure extraction, no network, no root needed) via `dpkg-deb -x "$src" .`. This avoids reimplementing `.deb` extraction and matches how nixpkgs unpacks other `.deb`-sourced packages.

### 3. Pin version + per-file hash in `nix/package.nix`; let `fetchurl`'s own hash check satisfy the "pinned, verifiable source" requirement
Rather than downloading `SHA256SUMS` at build time and cross-checking it against the fetched `.deb` (an extra network round-trip and extra logic), `fetchurl`'s `hash`/`sha256` argument already makes the derivation a fixed-output derivation: Nix refuses to proceed if the downloaded bytes don't match. The maintainer-facing step is simply: after cutting a release, copy that release's `.deb` URL and its `SHA256SUMS` entry into `nix/package.nix`'s `version`/`hash` fields. This satisfies the `nix-packaging` spec's "Pinned, Verifiable Release Source" requirement directly through Nix's own hash-checked fetcher, with no extra verification code to maintain.

### 4. Structure: thin root `flake.nix` importing `nix/package.nix` and `nix/devshell.nix`
Keeps each file small and single-purpose (the devShell and the package derivation are independent concerns with different inputs/review surface), and keeps the flake itself readable as just "inputs + which `nix/*.nix` provides each output" - the same spirit as this project's existing small, single-purpose modules, applied to new build tooling rather than to `extensions/tarot-core/`.

### 5. DevShell uses `pkgs.buildFHSEnv`, not a bare `mkShell`
`pnpm install`'s postinstall (Electron's own binary download, native `.node` module rebuilds for things like keytar-style secret storage) assumes an FHS layout (`/usr/lib`, a standard dynamic linker path, etc.) that NixOS doesn't provide outside an FHS-wrapped environment. A plain `mkShell` would hand the right tool *versions* to the `$PATH` but still leave those postinstall/native-build steps failing against NixOS's non-FHS filesystem. `buildFHSEnv` (the current, non-deprecated name; `buildFHSUserEnv` is its older alias) gives a shell that behaves like a normal FHS Linux distro for exactly those steps, matching what `build-linux-x64`'s plain Ubuntu runner provides today.

### 6. CI smoke-tests packaging against the just-built `.deb`, not the pinned release URL
`nix/package.nix`'s default `src` is `fetchurl` against a specific past GitHub Release (the pinned version). But the new `nix-build-smoke` CI job runs in the same workflow invocation that is *building* the next release's `.deb` - that release doesn't exist yet (and for a `workflow_dispatch` run, may never be tagged at all). So `nix-build-smoke` builds the package with `src` overridden to the artifact `build-linux-x64` just produced (e.g. `nix build .#default --override-input` isn't applicable to a plain argument, so this is done via `pkgs.tarot-ide.override { src = <path-to-just-built-.deb>; }` invoked through a small `nix build -f nix/package.nix ... --arg localDeb ...`-style entry point, or equivalently a Nix function argument default that tasks.md will pin down during implementation). This validates the packaging logic (`autoPatchelf`, desktop files, wrapper) on every CI run, independent of whether a GitHub Release exists yet.

## Risks / Trade-offs

- **[Risk] Chromium sandbox binary (`chrome-sandbox`) normally needs a setuid bit; Nix store paths are immutable and not root-owned, so the `.deb`'s postinst-applied `4755` can't be replicated in the store.** → Mitigation: rely on NixOS's default-enabled unprivileged user namespaces (the same fallback Chromium/Electron uses when no setuid helper is available), which is also exactly the situation nixpkgs' own `vscode`/`vscodium` packages are already shipped and used under. Full interactive sandboxing behavior is validated during implementation/testing rather than re-litigated here; it doesn't block the spec's required scenarios (which only exercise `--version` and desktop-entry presence, not interactive sandboxed launch).
- **[Risk] The pinned release URL/hash in `nix/package.nix` goes stale or 404s between releases if forgotten.** → Mitigation: bumping it is a required step every time a release is cut (tracked in `tasks.md` and callable out in the release checklist); `nix-build-smoke` validates the packaging logic on every CI run regardless (via Decision 6), so a stale *pin* surfaces the next time someone actually runs `nix build` against `main`, not silently.
- **[Risk] `autoPatchelfHook` may not find every runtime shared library Electron dlopen's at runtime (e.g. for GTK/at-spi2/cups/nss), since those aren't always picked up by static ELF analysis alone.** → Mitigation: seed `buildInputs` from nixpkgs' own `vscode.nix`/`vscodium.nix` `runtimeDependencies` list (already maintained upstream for exactly this problem) rather than deriving the list from scratch; adjust based on what fails at runtime during manual testing.

## Open Questions

- Exact Chromium sandbox flags/behavior needed for full interactive use on NixOS (beyond the `--version` smoke check) - resolved empirically during implementation testing; doesn't change the spec, the chosen approach, or the task breakdown above.
