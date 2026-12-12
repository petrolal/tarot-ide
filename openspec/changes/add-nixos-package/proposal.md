# Proposal

## Why

Tarot IDE currently ships Linux users only `.deb`/`.rpm` installers (`tarot-release.yml`), which assume a FHS distro with `dpkg`/`rpm`. NixOS and Nix-profile users have no supported way to build or install Tarot IDE: there is no `flake.nix` in the repo, and a plain `pnpm install` / `gulp` build fails on NixOS without a devShell providing a pinned Node/pnpm toolchain and the native headers (`libx11-dev`, `libxkbfile-dev`, `libsecret-1-dev`, `libkrb5-dev`) that `tarot-release.yml` installs via `apt-get`. This leaves a known, requested platform gap with no packaging story.

## What Changes

- Add a repo-root `flake.nix` (+ `flake.lock`) exposing, for `x86_64-linux`:
  - `devShells.default`: a Nix shell pinned to Node `24.22.3` (per `.nvmrc`) and `pnpm@12.16.0` (per `package.json#packageManager`), with the native build dependencies `tarot-release.yml`'s `build-linux-x64` job installs via `apt-get` (`build-essential`, `libx11-dev`, `libxkbfile-dev`, `libsecret-1-dev`, `libkrb5-dev`, `fakeroot`, `rpm`, `dpkg-dev`), wrapped in an FHS-compatible environment (`pkgs.buildFHSEnv`) so `pnpm install` postinstall scripts (Electron download, native module rebuilds) succeed on NixOS's non-FHS layout.
  - `packages.default` (`tarot-ide`): a derivation that fetches the official, already-published `.deb` artifact for a pinned release tag (built by the existing `build-linux-x64` CI job, verified against the project's published `SHA256SUMS`), unpacks it with `dpkg-deb`, repairs its ELF binaries/shared objects for the Nix store with `autoPatchelfHook`, and wraps the entry point with `makeWrapper` plus installs its desktop file/icon so it shows up in NixOS application menus.
  - `apps.default` so `nix run github:<org>/tarot-ide` works.
- Add a `nix-build-smoke` CI job to `tarot-release.yml` that runs `nix build .#default` and a headless `--version` smoke check against the freshly-built `.deb` from the same workflow run, mirroring the existing `smoke-test-linux-deb` job's clean-container pattern.
- Record the new platform in `docs/PROJECT_CONTEXT.md` §5's platform table.
- Add the `nix build` output symlink (`result`, `result-*`) to `.gitignore`.

**Non-goals (out of scope for this change):**
- Building the full Electron/VS Code toolchain from source inside a sandboxed, network-isolated Nix derivation (true from-source reproducibility). This repackages the existing CI-built `.deb`, the same pattern nixpkgs itself uses for `vscode`/`vscodium`/other Electron-based editors, because a from-source sandboxed build would additionally require vendoring the entire `pnpm` dependency graph and the Electron prebuilt binary through Nix fetchers — a materially larger, separate effort.
- A NixOS module (e.g. `programs.tarot-ide.enable`) or Home Manager module. Tarot IDE is a GUI application, not a service; users add `packages.default` to `environment.systemPackages` or `home.packages` directly, same as any other Nix-packaged GUI app.
- `aarch64-linux`, Darwin (`nix-darwin`), or Windows (WSL) outputs — the project's release pipeline doesn't build Linux arm64 or macOS today, so the flake tracks only what CI already produces (`x86_64-linux`).

## Capabilities

### New Capabilities
- `nix-packaging`: Tarot IDE is buildable in a Nix development shell and installable as a Nix-packaged binary (`packages.default`) on `x86_64-linux`, sourced from the project's existing signed release artifacts.

### Modified Capabilities
_None — no existing capability's requirements change; this adds a new distribution/build surface alongside the existing `.deb`/`.rpm` path without altering it._

## Impact

- **New files**: `flake.nix`, `flake.lock`, `nix/package.nix` (the `packages.default` derivation), `nix/devshell.nix` (the FHS devShell).
- **CI**: `.github/workflows/tarot-release.yml` gains a `nix-build-smoke` job (needs `build-linux-x64`), following the existing `smoke-test-linux-deb` clean-container pattern.
- **Docs**: `docs/PROJECT_CONTEXT.md` §5 platform table updated to list Nix/NixOS (`x86_64-linux`). `docs/UPSTREAM_SYNC.md` is unaffected — no `src/vs/` edits.
- **No `src/vs/` or `extensions/tarot-core/` changes** — this is build/release tooling, same category as the existing `build/gulpfile.vscode.linux.ts` and `.github/workflows/`, so it sits outside the AD-1 90%-in-`extensions/` boundary (which governs product functionality, not release packaging).
- **Dependencies**: adds a one-time hash-pin maintenance task (updating the fetched `.deb` URL/sha256 in `nix/package.nix`) whenever a new Tarot IDE release is cut — a manual step to track, not an automated one, in this change.
