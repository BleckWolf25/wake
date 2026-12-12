/**
 * @file heuristics.test.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Unit tests verifying cognitive state classification, thrash rules, and AST heuristics.
 *
 * @description
 * Tests Levenshtein command similarity, zero-AST-delta comment filtering, sustained flow shield
 * activation, and thrash detector triggers across rolling windows.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { describe, expect, it } from 'vitest';
import {
  computeAstDeltaHeuristic,
  computeLevenshteinDistance,
  createCognitiveEngine
} from '@/core/heuristics';
import type { HeuristicConfig } from '@/types/wake';

// ---------- CONSTANTS
const TEST_CONFIG: HeuristicConfig = {
  flowMinDurationMs: 360_000,
  flowIdleReleaseMs: 90_000,
  thrashWindowMs: 720_000,
  storageTtlDays: 7,
  storageMaxMb: 150
};

// ---------- TEST SUITE
describe('heuristics', () => {
  describe('computeLevenshteinDistance', () => {
    it('measures edit distance accurately for similar terminal test commands', () => {
      const distance = computeLevenshteinDistance('npm test -- lexer', 'npm test -- parser');

      expect(distance).toBe(4);
    });
  });

  describe('computeAstDeltaHeuristic', () => {
    it('returns zero ast delta when edits only change whitespace or comments', () => {
      const before = 'export function add(a: number, b: number) {\n  return a + b;\n}\n';
      const after =
        '// clarify sum\nexport function add(a: number, b: number) {\n\n  return a + b;\n}\n';

      const result = computeAstDeltaHeuristic(before, after, 2);

      expect(result.astDeltaScore).toBe(0);
      expect(result.symbolName).toBe('add');
    });
  });

  describe('createCognitiveEngine', () => {
    it('activates flow shield after sustained steady cadence above threshold', () => {
      const engine = createCognitiveEngine(TEST_CONFIG);
      const start = 1_000_000;

      for (let i = 0; i < 12; i += 1) {
        engine.pushEvents([
          {
            sessionId: 's1',
            ts: start + i * 600,
            kind: 'EDIT',
            filePath: 'src/lexer.ts',
            symbolName: 'parseToken',
            lineStart: 10,
            lineEnd: 12,
            astDeltaScore: 1.5,
            metaJson: null
          }
        ]);
      }

      const initialPulse = engine.evaluate(start + 7_000);

      for (let i = 1; i <= 8; i += 1) {
        engine.pushEvents([
          {
            sessionId: 's1',
            ts: start + 7_000 + i * 50_000,
            kind: 'EDIT',
            filePath: 'src/lexer.ts',
            symbolName: 'parseToken',
            lineStart: 10,
            lineEnd: 12,
            astDeltaScore: 1.2,
            metaJson: null
          }
        ]);
      }

      const sustainedPulse = engine.evaluate(start + 410_000);

      expect(initialPulse.state).toBe('FLOW');
      expect(initialPulse.isFlowShieldActive).toBe(false);
      expect(sustainedPulse.state).toBe('FLOW');
      expect(sustainedPulse.isFlowShieldActive).toBe(true);
    });

    it('triggers thrash state after four consecutive similar failing commands', () => {
      const engine = createCognitiveEngine(TEST_CONFIG);
      const start = 2_000_000;

      engine.pushEvents([
        {
          sessionId: 's2',
          ts: start,
          kind: 'EDIT',
          filePath: 'src/parser.ts',
          symbolName: 'parseExpr',
          lineStart: 42,
          lineEnd: 45,
          astDeltaScore: 1.0,
          metaJson: null
        },
        {
          sessionId: 's2',
          ts: start + 1_000,
          kind: 'CMD_END',
          filePath: null,
          symbolName: null,
          lineStart: null,
          lineEnd: null,
          astDeltaScore: 0,
          metaJson: JSON.stringify({ command: 'npm test -- parser', exitCode: 1 })
        },
        {
          sessionId: 's2',
          ts: start + 2_000,
          kind: 'CMD_END',
          filePath: null,
          symbolName: null,
          lineStart: null,
          lineEnd: null,
          astDeltaScore: 0,
          metaJson: JSON.stringify({ command: 'npm test -- parser', exitCode: 1 })
        },
        {
          sessionId: 's2',
          ts: start + 3_000,
          kind: 'CMD_END',
          filePath: null,
          symbolName: null,
          lineStart: null,
          lineEnd: null,
          astDeltaScore: 0,
          metaJson: JSON.stringify({ command: 'npm test -- parser -t', exitCode: 1 })
        },
        {
          sessionId: 's2',
          ts: start + 4_000,
          kind: 'CMD_END',
          filePath: null,
          symbolName: null,
          lineStart: null,
          lineEnd: null,
          astDeltaScore: 0,
          metaJson: JSON.stringify({ command: 'npm test -- parser', exitCode: 1 })
        }
      ]);

      const pulse = engine.evaluate(start + 5_000);

      expect(pulse.state).toBe('THRASH');
      expect(pulse.isThrashing).toBe(true);
      expect(pulse.thrashFilePath).toBe('src/parser.ts');
    });
  });
});
