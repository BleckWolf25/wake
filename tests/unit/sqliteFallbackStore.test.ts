/**
 * @file sqliteFallbackStore.test.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Unit tests verifying local SQLite WAL event logging, checkpoints, and trail queries.
 *
 * @description
 * Exercises workspace database creation inside an isolated temporary directory, secret scrubbing,
 * co-edit affinity counting, green-build checkpoint recovery, and resume trail reconstruction.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openSqliteFallbackStore } from '@/core/sqliteFallbackStore';

// ---------- STATE
const tempDirs: string[] = [];

// ---------- HELPER FUNCTIONS
function createTempRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-test-'));
  tempDirs.push(dir);
  return dir;
}

// ---------- TEST SUITE
describe('sqliteFallbackStore', () => {
  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('openSqliteFallbackStore', () => {
    it('stores scrubbed events, checkpoints, and co-edit affinity across files', () => {
      const root = createTempRoot();
      const store = openSqliteFallbackStore('file:///workspace/wake-demo', {
        storageRoot: root
      });
      const baseTs = 1_700_000_000_000;

      store.ingestBatch([
        {
          sessionId: 'sess-1',
          ts: baseTs,
          kind: 'EDIT',
          filePath: 'src/lexer.ts',
          symbolName: 'parseToken',
          lineStart: 142,
          lineEnd: 145,
          astDeltaScore: 1.5,
          metaJson: null
        },
        {
          sessionId: 'sess-1',
          ts: baseTs + 5_000,
          kind: 'EDIT',
          filePath: 'src/parser.ts',
          symbolName: 'parseStmt',
          lineStart: 30,
          lineEnd: 34,
          astDeltaScore: 2.0,
          metaJson: null
        },
        {
          sessionId: 'sess-1',
          ts: baseTs + 6_000,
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
        }
      ]);
      store.saveCheckpoint(baseTs + 10_000, 'TEST_PASS', 'src/lexer.ts', 'export const ok = 1;');

      const resume = store.queryResumeTrail(baseTs + 1_800_000);
      const coEdits = store.queryCoEditCount('src/parser.ts');
      const checkpoints = store.scrubAt(10);
      const rubberDuck = store.queryRubberDuckDiff('src/lexer.ts', 140, 145);
      store.close();

      expect(resume?.filePath).toBe('src/parser.ts');
      expect(resume?.failedCommand).toBe('npm test');
      expect(resume?.failedOutput).toContain('[REDACTED_BEARER]');
      expect(coEdits).toBe(1);
      expect(checkpoints).toHaveLength(1);
      expect(rubberDuck?.greenContent).toBe('export const ok = 1;');
    });
  });
});
