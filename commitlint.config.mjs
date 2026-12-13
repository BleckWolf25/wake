/**
 * @file commitlint.config.mjs
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Conventional Commits validation rules for Wake commit messages.
 *
 * @description
 * Enforces the Conventional Commits specification documented in CONTRIBUTING.md across local
 * Git hooks and GitHub Actions CI commit-range checks.
 *
 * @since 13/12/2026
 * @updated 13/12/2026
 */
// ---------- CONFIGURATION
/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  helpUrl: 'https://github.com/BleckWolf25/Wake/blob/main/CONTRIBUTING.md#commit-messages'
};
