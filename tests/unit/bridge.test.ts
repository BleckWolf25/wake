/**
 * @file bridge.test.ts
 *
 * @version 1.0.0
 * @author Wake Contributors
 * @license MIT
 *
 * @summary Unit tests verifying WakeBridge batching, FFI dispatch, and fallback persistence.
 *
 * @description
 * Exercises WakeBridge against the compiled native addon when present and against isolated
 * fallback storage, verifying secret scrubbing, checkpoints, pulse evaluation, and trail queries.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createWakeBridge } from '@/bridge';
import { WAKE_DEFAULTS } from '@/config/wakeConfig';

// ---------- STATE
const tempDirs: string[] = [];

// ---------- HELPER FUNCTIONS
function createTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-bridge-test-'));
  tempDirs.push(dir);
  return dir;
}

// ---------- TEST SUITE
describe('bridge', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('createWakeBridge', () => {
    it('flushes batches, evaluates pulse, and queries checkpoints without races', async () => {
      const storageRoot = createTempRoot();
      const bridge = createWakeBridge(process.cwd(), WAKE_DEFAULTS);
      const baseTs = 1_700_000_000_000;

      await bridge.initialize('file:///workspace/wake-bridge-demo', storageRoot);
      bridge.enqueueTextEdit('sess-bridge', {
        filePath: 'src/lexer.ts',
        ts: baseTs,
        lineStart: 2,
        lineEnd: 2,
        isUndoOrRedo: false,
        previousText: 'export function parse() { return 1; }',
        currentText: 'export function parse() { return 2; }'
      });
      bridge.enqueueEvent({
        sessionId: 'sess-bridge',
        ts: baseTs + 1_000,
        kind: 'CMD_END',
        filePath: null,
        symbolName: null,
        lineStart: null,
        lineEnd: null,
        astDeltaScore: 0,
        metaJson: JSON.stringify({
          command: 'npm test',
          exitCode: 1,
          stderr: 'Bearer abcdefgh1234567890'
        })
      });
      bridge.saveCheckpoint(baseTs + 2_000, 'TEST_PASS', 'src/lexer.ts', 'export const ok = 1;');

      const pulse = bridge.getPulse(baseTs + 3_000);
      const checkpoints = bridge.scrubAt(10);
      const trail = bridge.queryResumeTrail(baseTs + 60_000);
      const diff = bridge.queryRubberDuckDiff('src/lexer.ts', 1, 2);
      bridge.dispose();

      expect(pulse.lastActiveTs).toBe(baseTs + 1_000);
      expect(checkpoints).toHaveLength(1);
      expect(checkpoints[0]?.triggerReason).toBe('TEST_PASS');
      expect(trail?.filePath).toBe('src/lexer.ts');
      expect(trail?.failedOutput).toContain('[REDACTED_BEARER]');
      expect(diff?.greenContent).toBe('export const ok = 1;');
    });

    it('falls back cleanly when no native binary exists in extensionPath', async () => {
      const missingExtDir = createTempRoot();
      const storageRoot = createTempRoot();
      const bridge = createWakeBridge(missingExtDir, WAKE_DEFAULTS);
      const baseTs = 1_700_000_100_000;

      await bridge.initialize('file:///workspace/wake-fallback', storageRoot);
      bridge.enqueueEvent({
        sessionId: 'sess-fallback',
        ts: baseTs,
        kind: 'EDIT',
        filePath: 'src/index.ts',
        symbolName: 'main',
        lineStart: 1,
        lineEnd: 5,
        astDeltaScore: 1.5,
        metaJson: null
      });
      const pulse = bridge.getPulse(baseTs + 500);
      bridge.dispose();

      expect(['typescript-sqlite', 'memory']).toContain(bridge.backendMode);
      expect(pulse.state).toBe('EXPLORING');
    });
  });
});
