# Spec Delta

## Purpose

Lets NixOS and Nix-profile users build Tarot IDE from source in a reproducible development shell and install a working, launchable Tarot IDE binary via a Nix flake, without relying on `.deb`/`.rpm`/`apt`/`dpkg`.

## ADDED Requirements

### Requirement: Nix Development Shell for Building Tarot IDE
The system SHALL provide a Nix flake `devShells.default` output (for `x86_64-linux`) that supplies the pinned Node.js and pnpm toolchain, plus the native build dependencies the project's Linux CI build installs, so a developer can install dependencies and run the existing build tasks on NixOS without any out-of-band system package installation.

#### Scenario: Entering the devShell on NixOS
- **WHEN** a developer on NixOS runs `nix develop` in the repository root
- **THEN** the resulting shell provides Node.js 24.22.3, pnpm 12.16.0, and the native headers/tools (equivalent to `build-essential`, `libx11-dev`, `libxkbfile-dev`, `libsecret-1-dev`, `libkrb5-dev`, `fakeroot`, `rpm`, `dpkg-dev`) required by `pnpm install` and the Linux build gulp tasks

#### Scenario: Successful dependency install and build inside the devShell
- **WHEN** `pnpm install --frozen-lockfile` followed by `pnpm exec gulp vscode-linux-x64-min` is run inside the devShell on a stock NixOS system
- **THEN** both commands complete successfully, producing the same `../VSCode-linux-x64` build output the project's CI build produces on Ubuntu

### Requirement: Installable Nix Package
The system SHALL expose a Nix flake `packages.default` output (for `x86_64-linux`) that installs Tarot IDE as a working, launchable application via `nix build`/`nix profile install`, without requiring `dpkg` or `rpm` as the end user's package manager.

#### Scenario: Building the package
- **WHEN** a user runs `nix build .#default` (or `nix build github:<org>/tarot-ide#default`) for a pinned release tag
- **THEN** the build succeeds and produces a `result/bin/tarot` executable whose dynamic library dependencies all resolve from the Nix store, with no missing shared libraries

#### Scenario: Running the packaged binary
- **WHEN** the built package's entry point is launched as `result/bin/tarot --version`
- **THEN** it prints the Tarot IDE version and exits successfully, and the host system has no Microsoft/apt package source registered as a side effect

#### Scenario: Desktop integration
- **WHEN** the package is installed into a user or system profile (e.g. via `nix profile install`)
- **THEN** a desktop entry and icon for Tarot IDE appear in the installing environment's application launcher, using the same name/icon/URL-handler identity as the `.deb`/`.rpm` installers

### Requirement: Pinned, Verifiable Release Source
The Nix package SHALL build from a specific, version-pinned Tarot IDE release artifact whose checksum is checked against the project's published `SHA256SUMS`, so the package never silently tracks a moving or unverified upstream artifact.

#### Scenario: Checksum mismatch is rejected
- **WHEN** the fetched release artifact's hash does not match the hash pinned in the flake
- **THEN** `nix build` fails with a hash-mismatch error instead of producing a package built from unverified content

### Requirement: Linux x86_64 Scope
The Nix devShell and package outputs SHALL target `x86_64-linux` only, matching the architectures the project's release pipeline currently builds, and SHALL fail evaluation with an explicit "unsupported system" error on any other system rather than attempting a build that cannot succeed.

#### Scenario: Unsupported system
- **WHEN** `nix build .#default` (or `nix develop`) is attempted on a system other than `x86_64-linux` (e.g. `aarch64-linux` or `x86_64-darwin`)
- **THEN** flake evaluation fails with an explicit "unsupported system" error rather than silently attempting and failing a build
