{
  description = "Tarot IDE — build (devShell) and install (package) on NixOS/Nix";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-26.11";

  outputs = { self, nixpkgs }:
    let
      # The project's release pipeline (.github/workflows/tarot-release.yml)
      # only builds Linux x64 today; keeping outputs scoped to that one
      # system means requesting another (e.g. `--system aarch64-linux`)
      # fails with Nix's own "flake does not provide attribute" error
      # instead of silently attempting a build that can't succeed.
      system = "x86_64-linux";
      pkgs = import nixpkgs { inherit system; };
    in
    {
      devShells.${system}.default = import ./nix/devshell.nix { inherit pkgs; };

      packages.${system}.default = import ./nix/package.nix { inherit pkgs; };

      apps.${system}.default = {
        type = "app";
        program = "${self.packages.${system}.default}/bin/tarot";
      };
    };
}
