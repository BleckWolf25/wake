# @file flake.nix
#
# @version 1.0.0
# @author BleckWolf25
# @license MIT
#
# @summary Flake inputs, development shells, and formatter for Wake.
#
# @description
# Declares pinned nixpkgs inputs for reproducible Wake development across Linux and macOS,
# providing an isolated devShell with Node.js, Rust (including the wasm32 target),
# native build dependencies, supply-chain linters, and the official nixfmt formatter.
#
# @since 12/12/2026
# @updated 12/12/2026
# ---------- INPUTS
{
  description = "Wake - A local-first flight recorder and flow cockpit for VSCode";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  };

# ---------- OUTPUTS
  outputs =
    { self, nixpkgs }:
    let
      # ---------- LET BINDINGS
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = nixpkgs.lib.genAttrs systems;
    in
    {
      # ---------- DEV SHELLS
      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
          rustTargeted = pkgs.rustc.override {
            targets = [ "wasm32-unknown-unknown" ];
          };
        in
        {
          default = pkgs.mkShell {
            name = "wake-dev-shell";

            packages =
              with pkgs;
              [
                # JavaScript runtime & package manager
                nodejs_22

                # Rust toolchain with wasm32 target for fallback core
                rustTargeted
                cargo
                rustfmt
                clippy

                # Native compilation tools & C headers
                pkg-config
                zstd
                openssl

                # CI & supply-chain linters
                cargo-deny
                actionlint
              ]
              ++ pkgs.lib.optionals pkgs.stdenv.isDarwin (
                with pkgs.darwin.apple_sdk.frameworks;
                [
                  Security
                  CoreFoundation
                ]
              );

            shellHook = ''
              export RUST_BACKTRACE=1
              export RUST_SRC_PATH="${pkgs.rustPlatform.rustLibSrc}"
              echo "Wake dev shell - $(rustc --version)"
            '';
          };
        }
      );

      # ---------- FORMATTER
      formatter = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        pkgs.nixfmt-rfc-style or pkgs.nixfmt-tree or pkgs.nixpkgs-fmt
      );
    };
}
