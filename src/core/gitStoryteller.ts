/**
 * @file gitStoryteller.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Decision-trail formatter synthesizing causal Git commit and PR notes.
 *
 * @description
 * Converts a session's surviving symbol edits, reverted hypotheses, and failing test runs into
 * a concise Context & Rejected Approaches Markdown block for commit messages or clipboard export.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- IMPORTS
import type { DecisionTrailSummary } from '@/types/wake';

// ---------- PUBLIC METHODS
export function formatDecisionTrailMarkdown(summary: DecisionTrailSummary): string {
  const hasAny =
    summary.survivingFiles.length > 0 ||
    summary.abandonedHypotheses.length > 0 ||
    summary.failedCommands.length > 0;

  if (!hasAny) {
    return 'Context & Rejected Approaches: No recorded causal activity since HEAD.';
  }

  const lines: string[] = ['### Context & Rejected Approaches'];
  if (summary.survivingFiles.length > 0) {
    lines.push('', `- Surviving files: ${summary.survivingFiles.join(', ')}`);
  }
  if (summary.survivingSymbols.length > 0) {
    lines.push(`- Touched symbols: ${summary.survivingSymbols.join(', ')}`);
  }
  if (summary.abandonedHypotheses.length > 0) {
    lines.push('', 'Abandoned hypotheses:');
    for (const item of summary.abandonedHypotheses) lines.push(`- ${item}`);
  }
  if (summary.failedCommands.length > 0) {
    lines.push('', 'Observed failures prior to current state:');
    for (const cmd of summary.failedCommands) lines.push(`- ${cmd}`);
  }

  return lines.join('\n');
}
