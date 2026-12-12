/**
 * @file wake.ts
 *
 * @version 1.0.0
 * @author BleckWolf25
 * @license MIT
 *
 * @summary Core domain types and interfaces for Wake telemetry, heuristics, and UI surfaces.
 *
 * @description
 * Declares shared event records, cognitive state snapshots, checkpoint payloads, resume trails,
 * blast-radius statistics, and native bridge contracts used across the extension shell and store.
 *
 * @since 12/12/2026
 * @updated 12/12/2026
 */
// ---------- TYPES
/**
 * Represents the category of causal telemetry event recorded in local storage.
 */
export type WakeEventKind = 'EDIT' | 'FOCUS' | 'CMD_END' | 'UNDO' | 'GIT_HEAD';

/**
 * Represents the deterministic cognitive state classified by the sliding-window engine.
 */
export type CognitiveState = 'IDLE' | 'EXPLORING' | 'FLOW' | 'THRASH';

/**
 * Represents the trigger reason associated with a compressed buffer checkpoint.
 */
export type CheckpointTriggerReason = 'TEST_PASS' | 'PRE_THRASH' | 'MANUAL';

/**
 * Represents the active runtime backend powering Wake computation and storage.
 */
export type BridgeBackendMode = 'native' | 'wasm' | 'typescript-sqlite' | 'memory';

/**
 * Represents a single causal event pushed into the ring buffer and SQLite event log.
 */
export interface IngestEventInput {
  sessionId: string;
  ts: number;
  kind: WakeEventKind;
  filePath: string | null;
  symbolName: string | null;
  lineStart: number | null;
  lineEnd: number | null;
  astDeltaScore: number;
  metaJson: string | null;
}

/**
 * Represents a 2-second cognitive pulse evaluation returned by the state engine.
 */
export interface PulseSnapshot {
  state: CognitiveState;
  cadenceScore: number;
  entropyRatio: number;
  isFlowShieldActive: boolean;
  isThrashing: boolean;
  thrashReason: string | null;
  thrashFilePath: string | null;
  thrashLineStart: number | null;
  thrashLineEnd: number | null;
  bars: number[];
  lastActiveTs: number;
}

/**
 * Represents a decompressed historical buffer checkpoint for Ghost-Scrub or Rubber-Duck diffs.
 */
export interface CheckpointRecord {
  id: number;
  ts: number;
  triggerReason: CheckpointTriggerReason | string;
  filePath: string;
  content: string;
  summaryLabel: string;
}

/**
 * Represents the reconstructed pre-idle working trail shown by Black-Box Resume.
 */
export interface ResumeTrail {
  filePath: string;
  symbolName: string | null;
  lineStart: number;
  failedCommand: string | null;
  failedOutput: string | null;
  clipboardSnippet: string | null;
  lastEventTs: number;
}

/**
 * Represents the green-build snapshot and churn coordinates for a Rubber-Duck Gutter Diff.
 */
export interface RubberDuckDiff {
  filePath: string;
  greenTs: number;
  greenContent: string;
  churnedLineStart: number;
  churnedLineEnd: number;
}

/**
 * Represents synthesized session changes and abandoned hypotheses since the last HEAD commit.
 */
export interface DecisionTrailSummary {
  survivingFiles: string[];
  survivingSymbols: string[];
  abandonedHypotheses: string[];
  failedCommands: string[];
}

/**
 * Represents structural AST change weight and enclosing declaration metadata for an edit.
 */
export interface AstDeltaResult {
  astDeltaScore: number;
  symbolName: string | null;
  lineStart: number | null;
  lineEnd: number | null;
}

/**
 * Represents heuristic window and storage retention thresholds supplied to the state engine.
 */
export interface HeuristicConfig {
  flowMinDurationMs: number;
  flowIdleReleaseMs: number;
  thrashWindowMs: number;
  storageTtlDays: number;
  storageMaxMb: number;
}

/**
 * Represents full extension configuration resolved from VSCode settings and spec defaults.
 */
export interface WakeExtensionConfig extends HeuristicConfig {
  idleResumeThresholdMs: number;
  isFlowShieldEnabled: boolean;
  blastRadiusDwellMs: number;
  batchFlushMs: number;
  pulseIntervalMs: number;
  resumeFadeMs: number;
  resumeDismissKeystrokes: number;
  ringBufferCapacity: number;
}

/**
 * Represents a buffered keystroke edit metadata entry prior to AST delta enrichment.
 */
export interface BufferedTextEdit {
  filePath: string;
  ts: number;
  lineStart: number;
  lineEnd: number;
  isUndoOrRedo: boolean;
  previousText: string;
  currentText: string;
}
