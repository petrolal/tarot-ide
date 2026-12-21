# Packages Tarot IDE for Nix/NixOS by repairing the already CI-built,
# signed `.deb` release asset (see design.md in
# openspec/changes/add-nixos-package for why this doesn't rebuild from
# source inside the Nix sandbox). Accepts an optional `src` override so CI
# can smoke-test this against a `.deb` from the current workflow run
# instead of a published release (that release may not exist yet).
{ pkgs, src ? null }:

let
  pname = "tarot-ide";
  version = "1.0.0-beta.10";
  debFileName = "tarot_1.150.0-1797888953_amd64.deb";

  defaultSrc = pkgs.fetchurl {
    url = "https://github.com/petrolal/tarot-ide/releases/download/v${version}/${debFileName}";
    # Pinned from this release's own SHA256SUMS; fetchurl's own hash check
    # is what satisfies the "pinned, verifiable release source" requirement
    # — bump both together whenever `version` changes.
    sha256 = "b6b2655f7446c11800482638669389cdb73160fdc45d6df7d563a79f6880c1ae";
  };
in
pkgs.stdenv.mkDerivation {
  inherit pname version;

  src = if src == null then defaultSrc else src;

  nativeBuildInputs = with pkgs; [ dpkg autoPatchelfHook ];

  # Same runtime library set nixpkgs' own `vscode` derivation
  # (pkgs/applications/editors/vscode/generic.nix) needs for its bundled
  # Electron/Chromium — Tarot IDE is the same Electron shell — plus `krb5`
  # for the Kerberos-backed agent auth feature: `libkrb5-dev` is in
  # `build-linux-x64`'s apt install list but isn't something upstream VS
  # Code itself needs.
  buildInputs = with pkgs; [
    libsecret
    alsa-lib
    at-spi2-atk
    libgbm
    nss
    nspr
    systemdLibs
    webkitgtk_4_1
    libxkbfile
    libxtst
    libjpeg8.out
    pipewire
    libei
    krb5
  ];

  # dlopen()ed by Chromium rather than linked, so autoPatchelf's static ELF
  # scan won't find these on its own; nixpkgs' vscode.nix appends the same
  # set for the same reason.
  runtimeDependencies = with pkgs; [
    systemdLibs
    fontconfig.lib
    libdbusmenu
    wayland
    libsecret
    libpulseaudio
  ];

  dontBuild = true;
  dontConfigure = true;
  # Electron ships prebuilt V8/Chromium binaries; re-stripping them is
  # unnecessary and risks corrupting what autoPatchelf just repaired.
  dontStrip = true;

  unpackPhase = ''
    runHook preUnpack
    # Not `dpkg-deb -x`: its data.tar entry for chrome-sandbox carries mode
    # 4755 (setuid root), and the unprivileged Nix build sandbox can't
    # apply that bit — `dpkg-deb -x`'s own tar invocation aborts the whole
    # extraction on the EPERM. `--no-same-permissions` makes tar fall back
    # to umask-filtered modes instead of failing; chrome-sandbox simply
    # isn't setuid in the Nix store output (see design.md's "Chromium
    # sandbox" risk — Electron falls back to unprivileged user namespaces).
    dpkg-deb --fsys-tarfile "$src" | tar --no-same-permissions --no-same-owner -xf -
    runHook postUnpack
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    cp -r usr/share "$out/share"
    mkdir -p "$out/bin"
    # "tarot" is product.json#applicationName. This must be a symlink, not
    # a makeWrapper-generated file: usr/share/tarot/bin/tarot (the real CLI
    # launcher, same as the .deb's own /usr/bin symlink target) resolves
    # its own install root via `dirname "$(readlink -f "$0")"` only when
    # invoked through a symlink — a generated wrapper file breaks that and
    # makes it look for the Electron binary in the wrong directory.
    ln -s "$out/share/tarot/bin/tarot" "$out/bin/tarot"

    # The .deb's desktop files hardcode Exec=/usr/share/tarot/tarot (the
    # FHS install path baked in at CI build time), which doesn't exist on
    # NixOS; point them at this derivation's own launcher instead so the
    # application launcher entry actually runs.
    substituteInPlace "$out"/share/applications/*.desktop \
      --replace-quiet '/usr/share/tarot/tarot' "$out/bin/tarot"
    runHook postInstall
  '';

  meta = with pkgs.lib; {
    description = "Tarot IDE — agentic VS Code fork with BYOA orchestration";
    homepage = "https://github.com/petrolal/tarot-ide";
    license = licenses.gpl3Only;
    platforms = [ "x86_64-linux" ];
    mainProgram = "tarot";
  };
}
