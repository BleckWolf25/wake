# Changelog

All notable changes to this project will be documented in this file.

## [1.0.3] - 12/13/2026

### Fixed

- Publish all per-platform VSIX targets in a single `vsce publish` call. Previously only the first target (darwin-arm64) was uploaded because `--skip-duplicate` skipped the remaining files once the version existed, making the extension unavailable on other platforms.

## [1.0.2] - 12/13/2026

### Changed

- Renamed marketplace display name from `Wake` to `Wake Flight Recorder` because the display name `Wake` is already taken on the VS Code Marketplace.

## [1.0.1] - 12/13/2026

### Changed

- Renamed extension ID from `wake` to `wake-flight-recorder` because the identifier `wake` is already taken on the VS Code Marketplace (`sifive.wake`). Display name remains `Wake`.

## [1.0.0] - 12/12/2026

### Added

- Local-first VSCode Extension Host shell bundled with Rolldown (`dist/extension.js`) and lazy `onStartupFinished` activation.
- Rust `napi-rs` v3 native core (`crates/wake-core`) with `tree-sitter` incremental CST diffing, deterministic cognitive heuristics, secret scrubbing, and background-thread `rusqlite` WAL + Zstd storage.
- Automatic WASM (`wasm32-unknown-unknown`) and Node `node:sqlite` + TypeScript heuristic fallbacks.
- Flush-left 36px Status Bar Seismograph with 12-bar micro-oscilloscope and `wake-bow-wave.svg` mark.
- Black-Box Resume transient `CodeLens` breadcrumb strip (`8s` auto-fade / `3` keystrokes dismiss).
- Thrash & Rabbit-Hole Detector with vermilion gutter markers, `wake-green://` Rubber-Duck Gutter Diff, and `Checkpoint & Fork`.
- Adaptive Flow Shield with crash-safe `globalState` workspace chrome restoration.
- Edit-Blast-Radius Radar (`600ms` cursor dwell `CodeLens` combining LSP references and `co_edits` affinity).
- Ghost-Scrub Overlay (`Cmd/Ctrl + Shift + \`) for non-destructive checkpoint playback.
- Causal Commit & PR Storyteller (`Generate Causal Summary` in Source Control).
