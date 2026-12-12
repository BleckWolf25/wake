## Summary

<!-- Describe what changed and why. -->

## Verification

- [ ] `npm run check:all` passes locally (`typecheck`, `lint`, `check:rust`, native/WASM/ext builds, unit tests, runtime audit)
- [ ] New or fixed behavior includes deterministic tests

## Checklist

### Rust (`crates/wake-core`)

- [ ] `//!` header, `@version`/`@updated` synced, fixed-order section separators
- [ ] No `.unwrap()` in library code; errors preserve source chains via `thiserror`
- [ ] Structural changes and behavioral changes kept in separate commits when large

### TypeScript (`src/`, `tests/`)

- [ ] `@file` header updated; section banners preserved
- [ ] `strict` TypeScript with `unknown` in `catch` blocks and no runtime network calls

### CI / Workflows (`.github/`)

- [ ] Minimal `permissions:` declared; `timeout-minutes` set on every job
- [ ] All third-party `uses:` pinned to a 40-character commit SHA with `# vX.Y.Z`
- [ ] Untrusted context and secrets passed via step `env:`, never interpolated into `run:`
