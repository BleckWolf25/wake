# @file shell.nix
#
# @version 1.0.0
# @author BleckWolf25
# @license MIT
#
# @summary Development shell for Wake on Nix systems without flakes enabled.
#
# @since 12/12/2026
# @updated 12/12/2026
# ---------- ARGUMENTS
{
  pkgs ? import <nixpkgs> { },
}:

# ---------- LET BINDINGS
let
  rustTargeted = pkgs.rustc.override {
    targets = [ "wasm32-unknown-unknown" ];
  };
in
# ---------- CONFIG
pkgs.mkShell {
  name = "wake-dev-shell";

  packages =
    with pkgs;
    [
      nodejs_22
      rustTargeted
      cargo
      rustfmt
      clippy
      pkg-config
      zstd
      openssl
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
    echo "Wake dev shell — $(rustc --version)"
  '';
}
