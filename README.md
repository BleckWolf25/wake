# Wake

![CI/CD Build & Release](https://github.com/BleckWolf25/Wake/actions/workflows/ci.yml/badge.svg)

> A local-first flight recorder and flow cockpit for VSCode.

Wake is an analog-inspired, zero-cloud VSCode extension that instruments causal momentum-recording the relationship between file navigation, AST edits, and terminal execution-to protect flow states and make cognitive trails scrubbable.

- **Status Bar Seismograph** - Flush-left 36px 12-bar micro-oscilloscope, updated every 2 seconds.
- **Black-Box Resume** - Transient `CodeLens` breadcrumb strip reconstructing your last symbol, file, and failing command after an idle gap.
- **Thrash & Rabbit-Hole Detector** - Detects file-bounce loops, tight undo oscillations, and consecutive failing terminal runs with a **Rubber-Duck Gutter Diff** and **Checkpoint & Fork**.
- **Adaptive Flow Shield** - Collapses visual noise (minimap, inactive group dimming, Hint/Info squiggles, Do Not Disturb) during sustained flow with crash-safe `globalState` recovery.
- **Edit-Blast-Radius Radar** - Cursor-dwell `CodeLens` combining LSP reference counts with historical SQLite co-edit affinity.
- **Ghost-Scrub Overlay** - Non-destructive checkpoint playback (`Cmd/Ctrl + Shift + \`) with a 1px amber playhead ruler and 35% context dimming.
- **Causal Commit Storyteller** - Synthesizes surviving symbols, abandoned hypotheses, and observed failures into Source Control commit notes.

## 🚀 Getting Started

### Prerequisites

- **Node.js** 22.13.0 or higher (for built-in `node:sqlite` fallback and build tooling)
- **VSCode** 1.96.0 or higher
- **Rust toolchain** (optional, required only to compile the native `crates/wake-core` addon)

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/BleckWolf25/Wake.git
   cd Wake
   ```

2. Install dependencies:

   ```bash
   npm install
   ```

3. Build the extension (and optionally the Rust native core):

   ```bash
   npm run build
   npm run build:native
   ```

4. Package a platform `.vsix` or launch in VSCode Extension Development Host:

   ```bash
   npm run package:vsix
   code --install-extension wake-win32-x64-1.0.0.vsix --force
   ```

## 📝 Available Commands

- `npm run build` - Bundle `src/extension.ts` into `dist/extension.js` via Rolldown
- `npm run build:native` - Compile `crates/wake-core` into `native/` via `napi-rs`
- `npm run build:wasm` - Compile `crates/wake-core` to `wasm32-unknown-unknown`
- `npm run typecheck` - Run strict TypeScript type-checking (`tsc --noEmit`)
- `npm run lint` - Run `oxlint` and `biome check` across `src/` and `tests/`
- `npm run test:unit` - Run Vitest unit tests
- `npm run package:vsix` - Package the host platform `.vsix` artifact

## 🏗️ Project Structure

```zsh
wake/
├── assets/
│   ├── wake-icon.svg                  # Extension icon
│   └── walkthrough/                   # Onboarding walkthrough markdown steps
├── crates/
│   └── wake-core/                     # Rust napi-rs + tree-sitter + rusqlite WAL core
│       ├── Cargo.toml
│       ├── build.rs
│       └── src/
│           ├── ast_diff.rs            # Incremental tree-sitter CST diffing
│           ├── heuristics.rs          # Cadence, entropy, flow, and thrash state machine
│           ├── lib.rs                 # N-API v9 & WASM bindings
│           ├── sanitizer.rs           # In-memory secret scrubber
│           ├── storage.rs             # Background-thread SQLite WAL + Zstd checkpoints
│           └── types.rs               # Shared FFI structs
├── docs/
│   ├── NIXOS.md                       # NixOS setup & WASM/nix-ld guide
│   └── SPEC.md                        # System & product design specification
├── native/
│   ├── index.d.ts                     # Generated N-API TypeScript declarations
│   └── index.js                       # Platform native/WASI loader
├── scripts/
│   ├── copyWasm.mjs                   # Copies compiled wake_core.wasm into native/
│   ├── exportForLLMs.ps1              # Exports repository contents to Markdown
│   ├── installHooks.mjs               # Installs local Lefthook Git hooks
│   └── packageVsix.mjs                # Platform-specific VSIX packaging script
├── src/
│   ├── bridge.ts                      # 250ms ring-buffer batcher & native/WASM/SQLite loader
│   ├── config/                        # Signal palette, storage keys & configuration
│   ├── core/                          # Ring buffer, scrubber, heuristics, SQLite fallback, git storyteller
│   ├── types/                         # Shared TypeScript domain interfaces
│   ├── ui/                            # Seismograph, Resume, Thrash Gutter, Flow Shield, Radar, Ghost-Scrub
│   └── extension.ts                   # Thin VSCode Extension Host lifecycle adapter
├── tests/
│   └── unit/                          # Vitest unit test suite
├── biome.json                         # Biome formatter & linter configuration
├── Cargo.toml                         # Rust workspace manifest
├── commitlint.config.mjs              # Conventional Commits lint configuration
├── default.nix                        # Legacy Nix entrypoint delegating to shell.nix
├── deny.toml                          # Cargo dependency license & advisory policy
├── flake.nix                          # Nix flake devShell & formatter
├── lefthook.yml                       # Git hooks (pre-commit, commit-msg, pre-push)
├── package.json                       # Extension manifest & build scripts
├── rolldown.config.mjs                # Rolldown bundler configuration
├── rust-toolchain.toml                # Pinned Rust toolchain & wasm32 target
├── rustfmt.toml                       # Rust formatting rules
├── shell.nix                          # Nix development shell
├── tsconfig.json                      # Strict TypeScript configuration
└── vitest.config.mts                  # Vitest runner configuration
```

## 🧪 Testing

The project uses **Vitest** for unit testing core ring-buffer, secret-scrubbing, heuristic, SQLite persistence, and decision-trail formatting logic.

### Run Unit Tests

```bash
npm run test:unit
```

## 🤝 Contributing

Contributions are welcome! Please read our [Contributing Guidelines](CONTRIBUTING.md) before submitting a pull request.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

## 📄 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.

## 🔒 Security

For security concerns, please review our [Security Policy](SECURITY.md).

## 📧 Contact

For questions or support, please open an issue on GitHub or contact [joao.coutinho08@icloud.com](mailto:joao.coutinho08@icloud.com).

---

Built with ❤️ using TypeScript, Rust, and SQLite
