# Contributing to Wake

First off, thank you for taking the time to contribute! Contributions from the community help make Wake more reliable, fast, and helpful for everyone.

By participating in this project, you agree to abide by our [Code of Conduct](CODE_OF_CONDUCT.md).

---

## Table of Contents

- [Contributing to Wake](#contributing-to-wake)
  - [Table of Contents](#table-of-contents)
  - [How Can I Contribute?](#how-can-i-contribute)
    - [Reporting Bugs](#reporting-bugs)
    - [Suggesting Enhancements](#suggesting-enhancements)
    - [Documentation Improvements](#documentation-improvements)
    - [Pull Requests](#pull-requests)
  - [Development Setup](#development-setup)
    - [Prerequisites](#prerequisites)
    - [Setting Up Your Workspace](#setting-up-your-workspace)
    - [Development Commands](#development-commands)
  - [Style & Code Guidelines](#style--code-guidelines)
    - [TypeScript Coding Style](#typescript-coding-style)
    - [Rust Coding Style](#rust-coding-style)
    - [Commit Messages](#commit-messages)
  - [Testing](#testing)
    - [Writing Unit Tests](#writing-unit-tests)
  - [Security Vulnerabilities](#security-vulnerabilities)

---

## How Can I Contribute?

### Reporting Bugs

Before submitting a bug report, please:

1. Check the existing issues to ensure it hasn't been reported or resolved already.
2. Verify that it is reproducible on a clean workspace without conflicting extensions.
3. Open a GitHub Issue including:
   - Extension version and VSCode version
   - OS and architecture (Windows, macOS, Linux)
   - Step-by-step instructions to reproduce the issue
   - Relevant Extension Host logs or stack traces

### Suggesting Enhancements

If you have ideas for new features, heuristics, or cockpit surfaces:

1. Search the issues to verify your suggestion hasn't been discussed before.
2. Open a Feature Request describing the functionality, the problem it solves, and how it might be implemented.

### Documentation Improvements

If you find inaccurate information, typos, or outdated content in documentation, please open a Documentation Issue or submit a pull request with your improvements.

### Pull Requests

To submit code changes:

1. **Fork** the repository and create your branch from `main` (e.g., `feature/your-feature-name` or `fix/issue-description`).
2. Make your changes, keeping them focused. Avoid unrelated changes.
3. Write clean, readable code following our guidelines.
4. Ensure `npm run build`, `npm run typecheck`, `npm run lint`, and `npm run test:unit` all pass locally.
5. Submit a Pull Request (PR) with a clear description of the changes and references to any related issues.

---

## Development Setup

Wake is built with **TypeScript**, **Rolldown**, **Rust (`napi-rs` + `tree-sitter` + `rusqlite`)**, and **Vitest**.

### Prerequisites

- **Node.js** 22.13.0 or higher
- **VSCode** 1.96.0 or higher
- **Rust** stable toolchain (only required when modifying `crates/wake-core`)
- **Git**

### Setting Up Your Workspace

1. **Clone the repository:**

   ```bash
   git clone https://github.com/BleckWolf25/Wake.git
   cd Wake
   ```

2. **Install dependencies and build:**

   ```bash
   npm install
   npm run build
   ```

### Development Commands

Use the following npm scripts in your project root:

- **Bundle extension:**

  ```bash
  npm run build
  ```

- **Compile Rust native core:**

  ```bash
  npm run build:native
  ```

- **Run typecheck, lint, and unit tests:**

  ```bash
  npm run typecheck && npm run lint && npm run test:unit
  ```

- **Package VSIX for your platform:**

  ```bash
  npm run package:vsix
  ```

---

## Style & Code Guidelines

### TypeScript Coding Style

- **Formatting:** 2 spaces, single quotes, semicolons, no trailing commas, 100-character line width, LF endings.
- **File Headers & Banners:** Every `.ts` and `.mjs` file carries the standard `@file` JSDoc header and `// ---------- SECTION` banners.
- **Typing:** Strict TypeScript (`noImplicitAny`, `strictNullChecks`), `unknown` in `catch` blocks, and `import type` for type-only imports.

### Rust Coding Style

- **Formatting:** 4 spaces (`rustfmt`), 100-character line width, LF endings.
- **Safety:** Avoid `.unwrap()` in library code; propagate errors cleanly and convert to `napi::Error` at the FFI boundary.

### Commit Messages

Use Conventional Commits:

- `feat: ...` for a new feature
- `fix: ...` for a bug fix
- `docs: ...` for documentation changes
- `refactor: ...` for code style or internal design changes
- `test: ...` for adding or updating tests
- `chore: ...` for maintenance tasks

Example:

```text
feat(bridge): normalize null and undefined across napi-rs boundary
```

---

## Testing

This project uses **Vitest** for unit testing core modules.

### Writing Unit Tests

- Place test files in `tests/unit/<module>.test.ts`.
- Import units under test through the `@/` alias rather than relative paths into `src/`.
- Keep tests deterministic and isolated (use `os.tmpdir()` for filesystem/SQLite tests).

---

## Security Vulnerabilities

Please do not report security vulnerabilities in public issues. Refer to our [Security Policy](SECURITY.md) for instructions on how to report security issues privately.
