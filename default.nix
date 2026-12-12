# @file default.nix
#
# @version 1.0.0
# @author BleckWolf25
# @license MIT
#
# @summary Legacy Nix entrypoint delegating to shell.nix.
#
# @since 12/12/2026
# @updated 12/12/2026
# ---------- ARGUMENTS
{
  pkgs ? import <nixpkgs> { },
}:

# ---------- CONFIG
import ./shell.nix { inherit pkgs; }
