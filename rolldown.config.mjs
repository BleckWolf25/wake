/**
 * @file rolldown.config.mjs
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Rolldown bundler configuration compiling the VSCode extension entrypoint.
 *
 * @description
 * Bundles the TypeScript Extension Host shell into dist/extension.js in CommonJS format while
 * keeping vscode, Node built-ins, and native .node binary addons external.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'rolldown';

// ---------- CONSTANTS
const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(ROOT_DIR, 'src');

// ---------- CONFIGURATION
export default defineConfig({
  input: path.join(SRC_DIR, 'extension.ts'),
  platform: 'node',
  external: ['vscode', /^node:/, /\.node$/],
  resolve: {
    alias: {
      '@': SRC_DIR
    }
  },
  output: {
    file: path.join(ROOT_DIR, 'dist', 'extension.js'),
    format: 'cjs',
    sourcemap: true,
    codeSplitting: false
  }
});
