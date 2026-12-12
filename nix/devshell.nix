# Dev shell for building Tarot IDE on NixOS.
#
# `pnpm install`'s postinstall (Electron's own binary download, native
# `.node` module rebuilds) assumes an FHS layout that NixOS doesn't provide
# outside an FHS-wrapped environment, so this wraps a normal `mkShell`-style
# toolchain in `buildFHSEnv` rather than handing out bare packages.
{ pkgs }:

(pkgs.buildFHSEnv {
  name = "tarot-ide-dev";

  targetPkgs = p: with p; [
    nodejs_24
    corepack

    # Native build toolchain mirroring `build-linux-x64`'s apt install list
    # in .github/workflows/tarot-release.yml.
    gcc
    gnumake
    python3
    pkg-config
    libsecret
    libsecret.dev
    krb5
    krb5.dev
    libX11
    libX11.dev
    libxkbfile
    libxkbfile.dev
    xorgproto
    fakeroot
    rpm
    dpkg
    git
  ];

  profile = ''
    # package.json pins packageManager: pnpm@12.16.0; corepack reads that
    # field and fetches/pins the exact pnpm release, since nixpkgs' own
    # `pnpm` attribute tracks its own, generally different, patch version.
    export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
    corepack enable >/dev/null 2>&1 || true

    # This FHS env's pkg-config only searches /usr/lib/pkgconfig by
    # default; xproto.pc (needed by x11.pc's Requires:, for native-keymap's
    # node-gyp build) lives under /usr/share/pkgconfig, and some arch-
    # specific .pc files land under /usr/lib64/pkgconfig.
    export PKG_CONFIG_PATH="/usr/share/pkgconfig:/usr/lib/pkgconfig:/usr/lib64/pkgconfig''${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  '';
}).env
