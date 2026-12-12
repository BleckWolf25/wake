/**
 * @file gitStoryteller.test.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Unit tests verifying Markdown formatting for causal commit and PR decision trails.
 *
 * @description
 * Confirms empty-state fallback wording and structured Context & Rejected Approaches sections
 * combining surviving files, touched symbols, reverted hypotheses, and failing commands.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import { describe, expect, it } from 'vitest';
import { formatDecisionTrailMarkdown } from '@/core/gitStoryteller';

// ---------- TEST SUITEdescribe('gitStoryteller', () => {
describe('gitStoryteller', () => {
  describe('formatDecisionTrailMarkdown', () => {
    it('returns fallback note when no causal events exist since head', () => {
      const output = formatDecisionTrailMarkdown({
        survivingFiles: [],
        survivingSymbols: [],
        abandonedHypotheses: [],
        failedCommands: []
      });

      expect(output).toContain('No recorded causal activity since HEAD.');
    });

    it('formats surviving changes alongside abandoned hypotheses and failures', () => {
      const output = formatDecisionTrailMarkdown({
        survivingFiles: ['src/lexer.ts'],
        survivingSymbols: ['parseToken'],
        abandonedHypotheses: ['Reverted 3 edit iterations in `src/lexer.ts`'],
        failedCommands: ['`npm test` (exit 1)']
      });

      expect(output).toContain('### Context & Rejected Approaches');
      expect(output).toContain('src/lexer.ts');
      expect(output).toContain('parseToken');
      expect(output).toContain('Reverted 3 edit iterations');
      expect(output).toContain('`npm test` (exit 1)');
    });
  });
});
