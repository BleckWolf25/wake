/**
 * @file copyWasm.mjs
 *
 * @version 1.0.0
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Copies the compiled WASM core artifact into the native runtime directory.
 *
 * @description
 * Copies target/wasm32-unknown-unknown/release/wake_core.wasm into native/wake_core.wasm after
 * Cargo builds the WASM fallback target so WakeBridge and VSIX packaging locate it cleanly.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import fs from 'node:fs';
import path from 'node:path';

// ---------- CONSTANTS
const SOURCE_WASM = path.resolve('target', 'wasm32-unknown-unknown', 'release', 'wake_core.wasm');
const NATIVE_DIR = path.resolve('native');
const DEST_WASM = path.join(NATIVE_DIR, 'wake_core.wasm');

// ---------- MAIN
function main() {
  if (!fs.existsSync(SOURCE_WASM)) {
    console.error(`[wake:wasm] Missing compiled WASM artifact at ${SOURCE_WASM}.`);
    process.exitCode = 1;
    return;
  }

  fs.mkdirSync(NATIVE_DIR, { recursive: true });
  fs.copyFileSync(SOURCE_WASM, DEST_WASM);
  console.info('[wake:wasm] Copied wake_core.wasm to native/wake_core.wasm.');
}

main();
