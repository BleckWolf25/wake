/**
 * @file packageVsix.mjs
 *
 * @version 1.0.0
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Platform-specific VSIX packaging helper for Wake extension distributions.
 *
 * @description
 * Packages self-contained .vsix artifacts per VSCode target architecture using @vscode/vsce
 * directly via Node without shell invocation, verifying matching native binaries per target.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// ---------- CONSTANTS
const TARGET_BINARY_SUFFIXES = {
  'win32-x64': 'win32-x64-msvc.node',
  'darwin-arm64': 'darwin-arm64.node',
  'darwin-x64': 'darwin-x64.node',
  'linux-x64': 'linux-x64-gnu.node',
  'linux-arm64': 'linux-arm64-gnu.node'
};

// ---------- HELPER FUNCTIONS
function resolveVsceCliPath() {
  const runtimeRequire = createRequire(import.meta.url);
  const vscePkgPath = runtimeRequire.resolve('@vscode/vsce/package.json');
  const vscePkg = JSON.parse(fs.readFileSync(vscePkgPath, 'utf8'));
  const binRel = typeof vscePkg.bin === 'string' ? vscePkg.bin : vscePkg.bin?.vsce;
  if (!binRel) {
    throw new Error('Unable to locate @vscode/vsce CLI entrypoint.');
  }
  return path.resolve(path.dirname(vscePkgPath), binRel);
}

function resolveHostTarget() {
  const candidate = `${process.platform}-${process.arch}`;
  return Object.hasOwn(TARGET_BINARY_SUFFIXES, candidate) ? candidate : null;
}

function packageTarget(vsceCliPath, target) {
  const nativeDir = path.resolve('native');
  const expectedSuffix = TARGET_BINARY_SUFFIXES[target];
  const expectedAddon = path.join(nativeDir, `wake-core.${expectedSuffix}`);

  if (!fs.existsSync(expectedAddon)) {
    console.error(`[wake:package] Missing native binary for ${target}: expected ${expectedAddon}.`);
    process.exitCode = 1;
    return;
  }

  console.info(`[wake:package] Building VSIX for target ${target}.`);
  execFileSync(
    process.execPath,
    [vsceCliPath, 'package', '--target', target, '--allow-missing-repository'],
    { stdio: 'inherit' }
  );
}

// ---------- MAIN
function main() {
  const requested = process.argv.slice(2);
  const hostTarget = resolveHostTarget();
  const targets = requested.length > 0 ? requested : hostTarget ? [hostTarget] : [];

  if (targets.length === 0) {
    console.error('[wake:package] No VSIX target provided and host platform is unsupported.');
    process.exitCode = 1;
    return;
  }

  const vsceCliPath = resolveVsceCliPath();
  for (const target of targets) {
    if (!Object.hasOwn(TARGET_BINARY_SUFFIXES, target)) {
      console.error(`[wake:package] Unsupported VSIX target: ${target}.`);
      process.exitCode = 1;
      return;
    }
    packageTarget(vsceCliPath, target);
  }
}

main();
