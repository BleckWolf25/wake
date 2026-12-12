# NixOS Setup & Support Guide

Wake runs on NixOS both as an installed VSCode extension and as a development project.

---

## 1. Running the Extension in VSCode on NixOS

Wake uses a three-tier architecture so dynamic linker differences on NixOS never cause crashes:

- **Tier 1 (Native `napi-rs`):** Highest performance via incremental Tree-sitter CST diffing.
  Requires `programs.nix-ld.enable = true` on NixOS so the dynamic linker finds glibc.
- **Tier 2 (WebAssembly `wake_core.wasm`):** Automatic fallback when native `dlopen` fails.
  Zero NixOS configuration required; runs directly inside VSCode's Node runtime.
- **Tier 3 (Pure TypeScript + `node:sqlite`):** Engine and local storage fallback.

### Out-of-the-Box Operation (Tier 2 WASM Fallback)

If you install Wake from the Marketplace or `.vsix` on a stock NixOS machine without shims,
Wake automatically detects that the native `.node` binary cannot load and engages the
compiled WebAssembly fallback (`native/wake_core.wasm`). All telemetry and logging continue
running without user intervention.

### Enabling Tier 1 Native Acceleration via `nix-ld`

To run the native Rust addon directly without sandboxing, enable `nix-ld` in
`/etc/nixos/configuration.nix`:

```nix
programs.nix-ld = {
  enable = true;
  libraries = with pkgs; [
    stdenv.cc.cc.lib
    zlib
  ];
};
