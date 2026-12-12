/**
 * @file vitest.config.mts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Vitest unit test runner configuration for Wake core modules.
 *
 * @description
 * Configures Node test environment execution and maps the @ path alias to src so unit tests
 * import production modules cleanly without relative source paths.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// ---------- CONSTANTS
const ROOT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.join(ROOT_DIR, 'src');

// ---------- CONFIGURATION
export default defineConfig({
  resolve: {
    alias: {
      '@': SRC_DIR
    }
  },
  test: {
    environment: 'node',
    include: ['tests/unit/**/*.test.ts']
  }
});
