/**
 * @file installHooks.mjs
 *
 * @version 1.0.0
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Installs local Git hooks via Lefthook outside CI environments.
 *
 * @description
 * Resolves the locally installed lefthook entrypoint without spawning a shell and registers
 * Git hooks on developer clones while skipping cleanly in CI or non-Git source archives.
 *
 * @since 13/12/2026
 * @updated 13/12/2026
 */
// ---------- IMPORTS
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// ---------- CONSTANTS
const GIT_MARKER = path.resolve('.git');

// ---------- HELPER FUNCTIONS
function resolveLefthookCliPath() {
  const runtimeRequire = createRequire(import.meta.url);
  const pkgPath = runtimeRequire.resolve('lefthook/package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.lefthook;
  if (!binRel) {
    throw new Error('Unable to locate lefthook CLI entrypoint.');
  }
  return path.resolve(path.dirname(pkgPath), binRel);
}

// ---------- MAIN
function main() {
  if (process.env.CI || process.env.LEFTHOOK === '0' || !fs.existsSync(GIT_MARKER)) return;

  let cliPath;
  try {
    cliPath = resolveLefthookCliPath();
  } catch {
    return;
  }

  try {
    execFileSync(process.execPath, [cliPath, 'install'], { stdio: 'inherit' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown hook install error.';
    console.warn(`[wake:hooks] Skipping Git hook installation: ${message}`);
  }
}

main();
